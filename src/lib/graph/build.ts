import { db, newId, now } from "./../db";
import type { JobContext } from "./../jobs";
import { findOrCreateEntity, normalizeKey, resolveAllEntities } from "./resolve";
import type { EntityCandidate } from "./resolve";
import type { ExtractedRelation } from "./../ai/schemas";

/** Relation types where a source can only have one live target at a time. */
const EXCLUSIVE_RELATION_TYPES = new Set(["works_at"]);

type ParticipantRow = {
  document_id: string;
  name: string;
  email: string;
  role: string;
  entity_id: string | null;
};

type DocMeta = { id: string; ts: number };

function upsertEdge(
  sourceId: string,
  srcId: string,
  dstId: string,
  type: string,
  ts: number,
  weightDelta: number,
) {
  if (srcId === dstId) return;
  const conn = db();

  if (EXCLUSIVE_RELATION_TYPES.has(type)) {
    const live = conn
      .prepare(
        `SELECT id, dst_id FROM edges WHERE source_id = ? AND src_id = ? AND type = ? AND valid_to IS NULL`,
      )
      .get(sourceId, srcId, type) as { id: string; dst_id: string } | undefined;
    if (live && live.dst_id === dstId) return; // unchanged fact
    if (live) {
      const newEdgeId = newId("edge");
      conn.transaction(() => {
        // Insert the superseding edge first — `invalidated_by` is a foreign
        // key (enforced immediately, not deferred), so it must already exist
        // before the old edge can be made to reference it.
        conn
          .prepare(
            `INSERT INTO edges (id, source_id, src_id, dst_id, type, weight, valid_from, valid_to, ingested_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, NULL, ?)`,
          )
          .run(newEdgeId, sourceId, srcId, dstId, type, ts, now());
        conn
          .prepare(`UPDATE edges SET valid_to = ?, invalidated_by = ? WHERE id = ?`)
          .run(ts, newEdgeId, live.id);
      })();
      return;
    }
  } else {
    const live = conn
      .prepare(
        `SELECT id FROM edges WHERE source_id = ? AND src_id = ? AND dst_id = ? AND type = ? AND valid_to IS NULL`,
      )
      .get(sourceId, srcId, dstId, type) as { id: string } | undefined;
    if (live) {
      conn.prepare(`UPDATE edges SET weight = weight + ? WHERE id = ?`).run(weightDelta, live.id);
      return;
    }
  }

  conn
    .prepare(
      `INSERT INTO edges (id, source_id, src_id, dst_id, type, weight, valid_from, valid_to, ingested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    )
    .run(newId("edge"), sourceId, srcId, dstId, type, weightDelta, ts, now());
}

/** Step 1: turn From/To/Cc headers into person entities and "emailed" edges. */
function buildParticipantGraph(sourceId: string, ctx: JobContext, progressBase: number, progressTotal: number) {
  const conn = db();
  const pendingDocs = conn
    .prepare(
      `SELECT DISTINCT d.id AS id, d.ts AS ts FROM participants p
       JOIN documents d ON d.id = p.document_id
       WHERE d.source_id = ? AND p.entity_id IS NULL`,
    )
    .all(sourceId) as DocMeta[];

  let done = 0;
  for (const doc of pendingDocs) {
    if (ctx.signal.aborted) return;
    const rows = conn
      .prepare(`SELECT * FROM participants WHERE document_id = ?`)
      .all(doc.id) as ParticipantRow[];

    const resolved: { role: string; entityId: string }[] = [];
    for (const row of rows) {
      if (!row.email && !row.name) continue;
      const candidate: EntityCandidate = {
        name: row.name || row.email,
        type: "person",
        role: row.role === "from" ? "sender" : "recipient",
        email: row.email || undefined,
      };
      const entityId = findOrCreateEntity(sourceId, candidate, doc.id, doc.ts);
      conn
        .prepare(`UPDATE participants SET entity_id = ? WHERE document_id = ? AND email = ? AND role = ?`)
        .run(entityId, doc.id, row.email, row.role);
      resolved.push({ role: row.role, entityId });
    }

    const sender = resolved.find((r) => r.role === "from");
    if (sender) {
      for (const r of resolved) {
        if (r.role === "from") continue;
        upsertEdge(sourceId, sender.entityId, r.entityId, "emailed", doc.ts, 1);
      }
    }

    done++;
    ctx.setProgress(progressBase + done, progressTotal, `Linking senders & recipients… (${done}/${pendingDocs.length})`);
  }
}

type ExtractionRow = {
  document_id: string;
  entities_json: string;
  relations_json: string;
};

/** Step 2: fold LLM-extracted entities/relations into the graph. */
async function buildExtractionGraph(
  sourceId: string,
  ctx: JobContext,
  progressBase: number,
  progressTotal: number,
) {
  const conn = db();
  const pending = conn
    .prepare(
      `SELECT document_id, entities_json, relations_json FROM document_extractions
       WHERE source_id = ? AND graphed = 0`,
    )
    .all(sourceId) as ExtractionRow[];

  let done = 0;
  for (const row of pending) {
    if (ctx.signal.aborted) return;
    const doc = conn
      .prepare(`SELECT id, ts FROM documents WHERE id = ?`)
      .get(row.document_id) as DocMeta | undefined;
    if (!doc) continue;

    const entities = safeParse<EntityCandidate[]>(row.entities_json, []);
    const relations = safeParse<ExtractedRelation[]>(row.relations_json, []);

    const localMap = new Map<string, string>();
    // Participants already resolved in step 1 — let relations reference them by name.
    const participants = conn
      .prepare(`SELECT name, entity_id FROM participants WHERE document_id = ? AND entity_id IS NOT NULL`)
      .all(doc.id) as { name: string; entity_id: string }[];
    for (const p of participants) if (p.name) localMap.set(normalizeKey(p.name), p.entity_id);

    for (const candidate of entities) {
      if (!candidate.name || !candidate.type) continue;
      const entityId = findOrCreateEntity(sourceId, candidate, doc.id, doc.ts);
      localMap.set(normalizeKey(candidate.name), entityId);
    }

    for (const relation of relations) {
      const fromId = localMap.get(normalizeKey(relation.from ?? ""));
      const toId = localMap.get(normalizeKey(relation.to ?? ""));
      if (!fromId || !toId || fromId === toId) continue;
      upsertEdge(sourceId, fromId, toId, relation.type || "related_to", doc.ts, 1);
    }

    conn.prepare(`UPDATE document_extractions SET graphed = 1 WHERE document_id = ?`).run(doc.id);
    done++;
    ctx.setProgress(progressBase + done, progressTotal, `Building knowledge graph… (${done}/${pending.length})`);
  }
}

function safeParse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

/** Job runner entry point: participants → LLM extractions → entity dedupe. */
export async function buildGraph(ctx: JobContext): Promise<void> {
  const conn = db();
  const pendingParticipantDocs = (
    conn
      .prepare(
        `SELECT COUNT(DISTINCT p.document_id) AS n FROM participants p
         JOIN documents d ON d.id = p.document_id
         WHERE d.source_id = ? AND p.entity_id IS NULL`,
      )
      .get(ctx.sourceId) as { n: number }
  ).n;
  const pendingExtractions = (
    conn
      .prepare(`SELECT COUNT(*) AS n FROM document_extractions WHERE source_id = ? AND graphed = 0`)
      .get(ctx.sourceId) as { n: number }
  ).n;
  const total = pendingParticipantDocs + pendingExtractions + 1; // +1 for the dedupe pass

  ctx.setProgress(0, total, "Building knowledge graph…");
  buildParticipantGraph(ctx.sourceId, ctx, 0, total);
  if (ctx.signal.aborted) return;
  await buildExtractionGraph(ctx.sourceId, ctx, pendingParticipantDocs, total);
  if (ctx.signal.aborted) return;

  ctx.setProgress(total - 1, total, "Deduplicating entities…");
  await resolveAllEntities(ctx.sourceId);
  ctx.setProgress(total, total, "Knowledge graph up to date");

  conn
    .prepare(`UPDATE sync_state SET last_graph_built_at = ? WHERE source_id = ?`)
    .run(now(), ctx.sourceId);
}
