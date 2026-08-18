import { db, fromBlob } from "./db";
import { chatJson, embed } from "./ollama";
import { ANSWER_SCHEMA, type AnswerResult } from "./ai/schemas";
import { cosineSimilarity } from "./graph/similarity";

const RRF_K = 60;
const CONTEXT_SIZE = 8;
const MAX_SNIPPET_CHARS = 600;

export type RetrievedDocument = {
  documentId: string;
  title: string | null;
  snippet: string;
  fromEmail: string | null;
  ts: number;
  score: number;
  matchedVia: string[];
};

type RankedHit = { documentId: string; via: string };

/** Rough FTS5-safe query: quote each token so punctuation/operators in the
 * user's question can't break the MATCH syntax, OR them together. */
function sanitizeFtsQuery(query: string): string {
  const terms = query
    .split(/\s+/)
    .map((t) => t.replace(/["*]/g, "").trim())
    .filter(Boolean)
    .slice(0, 12);
  if (terms.length === 0) return "";
  return terms.map((t) => `"${t}"`).join(" OR ");
}

function ftsSearch(sourceId: string, query: string, limit: number): RankedHit[] {
  const ftsQuery = sanitizeFtsQuery(query);
  if (!ftsQuery) return [];
  try {
    const rows = db()
      .prepare(
        `SELECT f.document_id AS documentId FROM documents_fts f
         JOIN documents d ON d.id = f.document_id
         WHERE d.source_id = ? AND documents_fts MATCH ?
         ORDER BY bm25(documents_fts) LIMIT ?`,
      )
      .all(sourceId, ftsQuery, limit) as { documentId: string }[];
    return rows.map((r) => ({ documentId: r.documentId, via: "text" }));
  } catch {
    return []; // malformed FTS query — degrade gracefully rather than 500
  }
}

async function vectorSearch(sourceId: string, query: string, limit: number): Promise<RankedHit[]> {
  const [queryVector] = await embed([query]);
  const rows = db()
    .prepare(`SELECT document_id, vector FROM document_embeddings WHERE source_id = ?`)
    .all(sourceId) as { document_id: string; vector: Buffer }[];
  if (rows.length === 0) return [];

  const q = Float32Array.from(queryVector);
  const scored = rows
    .map((r) => ({ documentId: r.document_id, score: cosineSimilarity(q, fromBlob(r.vector)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map((s) => ({ documentId: s.documentId, via: "semantic" }));
}

/** Entities mentioned in the seed docs → their 1-hop neighbours → other docs about those neighbours. */
function graphExpand(sourceId: string, seedDocIds: string[], limit: number): RankedHit[] {
  if (seedDocIds.length === 0) return [];
  const conn = db();
  const placeholders = seedDocIds.map(() => "?").join(",");

  const seedEntities = conn
    .prepare(
      `SELECT DISTINCT entity_id FROM participants WHERE document_id IN (${placeholders}) AND entity_id IS NOT NULL`,
    )
    .all(...seedDocIds) as { entity_id: string }[];
  if (seedEntities.length === 0) return [];
  const entityIds = seedEntities.map((e) => e.entity_id);
  const entPlaceholders = entityIds.map(() => "?").join(",");

  const neighborRows = conn
    .prepare(
      `SELECT DISTINCT CASE WHEN src_id IN (${entPlaceholders}) THEN dst_id ELSE src_id END AS neighbor
       FROM edges WHERE source_id = ? AND valid_to IS NULL
       AND (src_id IN (${entPlaceholders}) OR dst_id IN (${entPlaceholders}))`,
    )
    .all(...entityIds, sourceId, ...entityIds, ...entityIds) as { neighbor: string }[];
  const neighborIds = [...entityIds, ...neighborRows.map((n) => n.neighbor)];
  if (neighborIds.length === 0) return [];
  const neighPlaceholders = neighborIds.map(() => "?").join(",");

  const docRows = conn
    .prepare(
      `SELECT DISTINCT document_id FROM participants WHERE entity_id IN (${neighPlaceholders}) LIMIT ?`,
    )
    .all(...neighborIds, limit) as { document_id: string }[];
  return docRows.map((r) => ({ documentId: r.document_id, via: "graph" }));
}

/** Reciprocal Rank Fusion: combine several ranked lists into one score per document. */
function fuse(lists: RankedHit[][]): Map<string, { score: number; via: Set<string> }> {
  const scores = new Map<string, { score: number; via: Set<string> }>();
  for (const list of lists) {
    list.forEach((hit, rank) => {
      const entry = scores.get(hit.documentId) ?? { score: 0, via: new Set<string>() };
      entry.score += 1 / (RRF_K + rank + 1);
      entry.via.add(hit.via);
      scores.set(hit.documentId, entry);
    });
  }
  return scores;
}

function loadDocMeta(ids: string[]): Map<string, { title: string | null; snippet: string | null; body: string | null; from_email: string | null; ts: number }> {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = db()
    .prepare(`SELECT id, title, snippet, body, from_email, ts FROM documents WHERE id IN (${placeholders})`)
    .all(...ids) as { id: string; title: string | null; snippet: string | null; body: string | null; from_email: string | null; ts: number }[];
  return new Map(rows.map((r) => [r.id, r]));
}

/** Hybrid retrieval: full-text + semantic + graph expansion, fused via RRF. */
export async function hybridRetrieve(
  sourceId: string,
  query: string,
  limit = CONTEXT_SIZE,
): Promise<RetrievedDocument[]> {
  const fanout = Math.max(limit * 3, 20);
  const [textHits, vectorHits] = await Promise.all([
    Promise.resolve(ftsSearch(sourceId, query, fanout)),
    vectorSearch(sourceId, query, fanout),
  ]);
  const seedIds = [...new Set([...textHits, ...vectorHits].map((h) => h.documentId))].slice(0, 15);
  const graphHits = graphExpand(sourceId, seedIds, fanout);

  const fused = fuse([textHits, vectorHits, graphHits]);
  const ranked = [...fused.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, limit);
  const meta = loadDocMeta(ranked.map(([id]) => id));

  return ranked
    .map(([documentId, { score, via }]) => {
      const doc = meta.get(documentId);
      if (!doc) return null;
      const snippetSource = doc.snippet || doc.body || "";
      return {
        documentId,
        title: doc.title,
        snippet: snippetSource.slice(0, MAX_SNIPPET_CHARS),
        fromEmail: doc.from_email,
        ts: doc.ts,
        score,
        matchedVia: [...via],
      };
    })
    .filter((d): d is RetrievedDocument => d !== null);
}

export type AskResult = { answer: string; citations: string[]; context: RetrievedDocument[] };

const ANSWER_SYSTEM = `You answer questions about the user's email using only the provided context. If the context doesn't contain the answer, say so plainly instead of guessing. Cite the document_id of every email you rely on.`;

export async function answerQuestion(sourceId: string, question: string): Promise<AskResult> {
  const context = await hybridRetrieve(sourceId, question);
  const contextBlock = context
    .map((d) => `[${d.documentId}] From: ${d.fromEmail ?? "?"} | ${d.title ?? "(no subject)"}\n${d.snippet}`)
    .join("\n\n");

  const result = await chatJson<AnswerResult>({
    system: ANSWER_SYSTEM,
    prompt: `Context (email excerpts):\n${contextBlock || "(no relevant emails found)"}\n\nQuestion: ${question}`,
    schema: ANSWER_SCHEMA,
  });

  return { answer: result.answer, citations: result.citations, context };
}
