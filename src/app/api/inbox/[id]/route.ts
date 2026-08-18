import { db, fromBlob } from "@/lib/db";
import { withSource } from "@/lib/api";
import { cosineSimilarity } from "@/lib/graph/similarity";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return withSource((source) => {
    const conn = db();
    const doc = conn.prepare(`SELECT * FROM documents WHERE id = ? AND source_id = ?`).get(id, source.id) as
      | Record<string, unknown>
      | undefined;
    if (!doc) {
      const err = new Error("Email not found") as Error & { status?: number };
      err.status = 404;
      throw err;
    }

    const analysis = conn.prepare(`SELECT * FROM document_analysis WHERE document_id = ?`).get(id);

    const entities = conn
      .prepare(
        `SELECT DISTINCT e.id, e.type, e.name, e.email FROM observations o
         JOIN entities e ON e.id = o.entity_id WHERE o.document_id = ?`,
      )
      .all(id);

    const thread = conn
      .prepare(
        `SELECT id, title, from_name, from_email, ts, snippet FROM documents
         WHERE thread_key = (SELECT thread_key FROM documents WHERE id = ?) AND source_id = ? AND id != ?
         ORDER BY ts ASC`,
      )
      .all(id, source.id, id);

    const myEmbedding = conn
      .prepare(`SELECT vector FROM document_embeddings WHERE document_id = ?`)
      .get(id) as { vector: Buffer } | undefined;

    let similar: { id: string; title: string | null; ts: number; score: number }[] = [];
    if (myEmbedding) {
      const vec = fromBlob(myEmbedding.vector);
      const others = conn
        .prepare(
          `SELECT e.document_id, e.vector, d.title, d.ts FROM document_embeddings e
           JOIN documents d ON d.id = e.document_id
           WHERE e.source_id = ? AND e.document_id != ?`,
        )
        .all(source.id, id) as { document_id: string; vector: Buffer; title: string | null; ts: number }[];
      similar = others
        .map((o) => ({ id: o.document_id, title: o.title, ts: o.ts, score: cosineSimilarity(vec, fromBlob(o.vector)) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
    }

    const groups = conn
      .prepare(
        `SELECT g.id, g.label, g.kind FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.document_id = ?`,
      )
      .all(id);

    return { document: doc, analysis, entities, thread, similar, groups };
  });
}
