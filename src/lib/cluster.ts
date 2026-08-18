import { db, fromBlob, newId, now } from "./db";
import { chatJson } from "./ollama";
import { CLUSTER_LABEL_SCHEMA, type ClusterLabel } from "./ai/schemas";
import { cosineSimilarity } from "./graph/similarity";
import type { JobContext } from "./jobs";

const SEMANTIC_THRESHOLD = 0.62;
const MIN_CLUSTER_SIZE = 2;
const MAX_REPRESENTATIVES = 8;
const MAX_LABELED_CLUSTERS = 60; // caps LLM calls per clustering run

type EmbeddingRow = { document_id: string; vector: Buffer; dim: number };
type DocMeta = { id: string; title: string | null; snippet: string | null; ts: number; from_email: string | null };

function replaceGroups(
  sourceId: string,
  kind: string,
  groups: { label: string; summary: string | null; keywords: string[]; members: { documentId: string; score: number }[] }[],
) {
  const conn = db();
  const wipe = conn.transaction(() => {
    const old = conn.prepare(`SELECT id FROM groups WHERE source_id = ? AND kind = ?`).all(sourceId, kind) as {
      id: string;
    }[];
    const deleteMembers = conn.prepare(`DELETE FROM group_members WHERE group_id = ?`);
    const deleteGroup = conn.prepare(`DELETE FROM groups WHERE id = ?`);
    for (const g of old) {
      deleteMembers.run(g.id);
      deleteGroup.run(g.id);
    }

    const insertGroup = conn.prepare(
      `INSERT INTO groups (id, source_id, kind, label, summary, keywords_json, size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMember = conn.prepare(
      `INSERT OR IGNORE INTO group_members (group_id, document_id, score) VALUES (?, ?, ?)`,
    );
    for (const g of groups) {
      if (g.members.length === 0) continue;
      const id = newId("grp");
      insertGroup.run(id, sourceId, kind, g.label, g.summary, JSON.stringify(g.keywords), g.members.length, now());
      for (const m of g.members) insertMember.run(id, m.documentId, m.score);
    }
  });
  wipe();
}

function stripSubjectPrefix(subject: string): string {
  return subject.replace(/^\s*(re|fwd?|fw)\s*:\s*/i, "").trim() || subject;
}

/** Free, instant groupings computed straight from stored fields. */
export function buildDeterministicGroups(sourceId: string): void {
  const conn = db();

  // By thread.
  const threads = conn
    .prepare(
      `SELECT thread_key, COUNT(*) AS n, MAX(title) AS title FROM documents
       WHERE source_id = ? GROUP BY thread_key HAVING n >= 2`,
    )
    .all(sourceId) as { thread_key: string; n: number; title: string | null }[];
  replaceGroups(
    sourceId,
    "thread",
    threads.map((t) => ({
      label: stripSubjectPrefix(t.title ?? "(no subject)"),
      summary: null,
      keywords: [],
      members: (
        conn.prepare(`SELECT id FROM documents WHERE thread_key = ? AND source_id = ?`).all(t.thread_key, sourceId) as {
          id: string;
        }[]
      ).map((d) => ({ documentId: d.id, score: 1 })),
    })),
  );

  // By sender domain.
  const domains = conn
    .prepare(
      `SELECT SUBSTR(from_email, INSTR(from_email, '@') + 1) AS domain, COUNT(*) AS n
       FROM documents WHERE source_id = ? AND from_email LIKE '%@%' GROUP BY domain HAVING n >= 2`,
    )
    .all(sourceId) as { domain: string; n: number }[];
  replaceGroups(
    sourceId,
    "domain",
    domains.map((d) => ({
      label: d.domain,
      summary: null,
      keywords: [],
      members: (
        conn
          .prepare(`SELECT id FROM documents WHERE source_id = ? AND from_email LIKE ?`)
          .all(sourceId, `%@${d.domain}`) as { id: string }[]
      ).map((doc) => ({ documentId: doc.id, score: 1 })),
    })),
  );

  // By AI category.
  const categories = conn
    .prepare(
      `SELECT category, COUNT(*) AS n FROM document_analysis WHERE source_id = ? GROUP BY category HAVING n >= 2`,
    )
    .all(sourceId) as { category: string; n: number }[];
  replaceGroups(
    sourceId,
    "category",
    categories.map((c) => ({
      label: c.category[0].toUpperCase() + c.category.slice(1),
      summary: null,
      keywords: [],
      members: (
        conn
          .prepare(`SELECT document_id FROM document_analysis WHERE source_id = ? AND category = ?`)
          .all(sourceId, c.category) as { document_id: string }[]
      ).map((d) => ({ documentId: d.document_id, score: 1 })),
    })),
  );
}

type LeaderCluster = { centroid: Float32Array; members: { documentId: string; vector: Float32Array; score: number }[] };

function leaderCluster(embeddings: { documentId: string; vector: Float32Array }[]): LeaderCluster[] {
  const clusters: LeaderCluster[] = [];
  for (const e of embeddings) {
    let best: { cluster: LeaderCluster; score: number } | null = null;
    for (const cluster of clusters) {
      const score = cosineSimilarity(e.vector, cluster.centroid);
      if (score >= SEMANTIC_THRESHOLD && (!best || score > best.score)) best = { cluster, score };
    }
    if (best) {
      best.cluster.members.push({ documentId: e.documentId, vector: e.vector, score: best.score });
      // Running mean centroid update.
      const n = best.cluster.members.length;
      const centroid = best.cluster.centroid;
      for (let i = 0; i < centroid.length; i++) {
        centroid[i] = centroid[i] + (e.vector[i] - centroid[i]) / n;
      }
    } else {
      clusters.push({ centroid: Float32Array.from(e.vector), members: [{ documentId: e.documentId, vector: e.vector, score: 1 }] });
    }
  }
  return clusters;
}

async function labelCluster(docs: DocMeta[]): Promise<ClusterLabel> {
  const sample = docs
    .slice(0, MAX_REPRESENTATIVES)
    .map((d, i) => `${i + 1}. From ${d.from_email ?? "?"}: "${d.title ?? ""}" — ${d.snippet ?? ""}`)
    .join("\n");
  return chatJson<ClusterLabel>({
    system:
      "You name clusters of related emails for a dashboard. Labels are short (2-5 words) and specific — avoid vague labels like 'Various emails'.",
    prompt: `These emails were grouped as semantically related:\n${sample}\n\nGive this group a label, a one-sentence summary, and up to 6 keywords.`,
    schema: CLUSTER_LABEL_SCHEMA,
  });
}

/** Embedding-based clustering + LLM labeling. Slower — reports progress. */
async function buildSemanticGroups(sourceId: string, ctx: JobContext): Promise<void> {
  const conn = db();
  const rows = conn
    .prepare(`SELECT document_id, vector, dim FROM document_embeddings WHERE source_id = ?`)
    .all(sourceId) as EmbeddingRow[];
  if (rows.length === 0) {
    ctx.setProgress(1, 1, "No embeddings yet — run Embed first");
    return;
  }

  const embeddings = rows.map((r) => ({ documentId: r.document_id, vector: fromBlob(r.vector) }));
  const clusters = leaderCluster(embeddings).sort((a, b) => b.members.length - a.members.length);

  const real = clusters.filter((c) => c.members.length >= MIN_CLUSTER_SIZE);
  const outliers = clusters.filter((c) => c.members.length < MIN_CLUSTER_SIZE);

  const docMetaStmt = conn.prepare(
    `SELECT id, title, snippet, ts, from_email FROM documents WHERE id = ?`,
  );
  const getMeta = (id: string) => docMetaStmt.get(id) as DocMeta | undefined;

  const labeled: { label: string; summary: string | null; keywords: string[]; members: { documentId: string; score: number }[] }[] = [];
  const toLabel = real.slice(0, MAX_LABELED_CLUSTERS);
  const overflow = real.slice(MAX_LABELED_CLUSTERS);

  let done = 0;
  const total = toLabel.length + 1;
  for (const cluster of toLabel) {
    if (ctx.signal.aborted) return;
    const sorted = [...cluster.members].sort((a, b) => b.score - a.score);
    const docs = sorted.map((m) => getMeta(m.documentId)).filter((d): d is DocMeta => !!d);
    let label: ClusterLabel;
    try {
      label = await labelCluster(docs);
    } catch {
      label = { label: docs[0]?.title ?? "Untitled group", summary: "", keywords: [] };
    }
    labeled.push({
      label: label.label,
      summary: label.summary,
      keywords: label.keywords,
      members: cluster.members.map((m) => ({ documentId: m.documentId, score: m.score })),
    });
    done++;
    ctx.setProgress(done, total, `Labeling clusters… (${done}/${toLabel.length})`);
  }

  // Clusters beyond the label budget still get grouped, just unlabeled by size.
  for (const cluster of overflow) {
    labeled.push({
      label: `Group of ${cluster.members.length}`,
      summary: null,
      keywords: [],
      members: cluster.members.map((m) => ({ documentId: m.documentId, score: m.score })),
    });
  }

  const ungroupedMembers = outliers.flatMap((c) => c.members.map((m) => ({ documentId: m.documentId, score: 0 })));
  if (ungroupedMembers.length > 0) {
    labeled.push({ label: "Ungrouped", summary: null, keywords: [], members: ungroupedMembers });
  }

  replaceGroups(sourceId, "semantic", labeled);
  ctx.setProgress(total, total, `Grouped into ${labeled.length} clusters`);
}

/** Job runner entry point: deterministic groups (instant) + semantic clustering (LLM-labeled). */
export async function runClustering(ctx: JobContext): Promise<void> {
  buildDeterministicGroups(ctx.sourceId);
  await buildSemanticGroups(ctx.sourceId, ctx);
  db().prepare(`UPDATE sync_state SET last_grouped_at = ? WHERE source_id = ?`).run(now(), ctx.sourceId);
}
