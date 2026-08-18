import { db, now, toBlob } from "./../db";
import { config } from "./../env";
import { embed } from "./../ollama";
import type { JobContext } from "./../jobs";

const BATCH_SIZE = 16;
const MAX_TEXT_CHARS = 2000;

type EmbedCandidate = {
  id: string;
  title: string | null;
  snippet: string | null;
  summary: string | null;
};

function pendingDocuments(sourceId: string): EmbedCandidate[] {
  return db()
    .prepare(
      `SELECT d.id, d.title, d.snippet, a.summary
       FROM documents d
       LEFT JOIN document_embeddings e ON e.document_id = d.id
       LEFT JOIN document_analysis a ON a.document_id = d.id
       WHERE d.source_id = ? AND e.document_id IS NULL
       ORDER BY d.ts DESC`,
    )
    .all(sourceId) as EmbedCandidate[];
}

function textFor(doc: EmbedCandidate): string {
  const parts = [doc.title ?? "", doc.summary ?? doc.snippet ?? ""];
  return parts.join("\n").slice(0, MAX_TEXT_CHARS).trim() || "(empty email)";
}

/** Job runner entry point: embeds every document that has no vector yet. */
export async function embedPendingDocuments(ctx: JobContext): Promise<void> {
  const docs = pendingDocuments(ctx.sourceId);
  ctx.setProgress(0, docs.length, docs.length ? "Embedding emails…" : "Nothing to embed");
  if (docs.length === 0) return;

  const conn = db();
  const insert = conn.prepare(
    `INSERT INTO document_embeddings (document_id, source_id, dim, vector, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(document_id) DO UPDATE SET dim = excluded.dim, vector = excluded.vector,
       model = excluded.model, created_at = excluded.created_at`,
  );

  let done = 0;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    if (ctx.signal.aborted) return;
    const batch = docs.slice(i, i + BATCH_SIZE);
    const vectors = await embed(batch.map(textFor));

    const insertBatch = conn.transaction(() => {
      batch.forEach((doc, idx) => {
        const vec = vectors[idx];
        insert.run(doc.id, ctx.sourceId, vec.length, toBlob(vec), config.ollama.embedModel, now());
      });
    });
    insertBatch();

    done += batch.length;
    ctx.setProgress(done, docs.length, `Embedding emails… (${done}/${docs.length})`);
  }

  conn.prepare(`UPDATE sync_state SET last_embedded_at = ? WHERE source_id = ?`).run(now(), ctx.sourceId);
}
