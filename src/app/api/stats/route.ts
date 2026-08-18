import { db } from "@/lib/db";
import { withSource } from "@/lib/api";
import { graphStats, topEntities } from "@/lib/graph/query";
import { health } from "@/lib/ollama";

export async function GET() {
  return withSource(async (source) => {
    const conn = db();
    const sourceId = source.id;

    const counts = conn
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM documents WHERE source_id = ?) AS total,
           (SELECT COUNT(*) FROM documents WHERE source_id = ? AND is_unread = 1) AS unread,
           (SELECT COUNT(*) FROM document_analysis WHERE source_id = ? AND needs_reply = 1) AS needsReply,
           (SELECT COUNT(*) FROM documents d LEFT JOIN document_analysis a ON a.document_id = d.id
              WHERE d.source_id = ? AND a.document_id IS NULL) AS pendingAnalysis,
           (SELECT COUNT(*) FROM documents d LEFT JOIN document_embeddings e ON e.document_id = d.id
              WHERE d.source_id = ? AND e.document_id IS NULL) AS pendingEmbeddings`,
      )
      .get(sourceId, sourceId, sourceId, sourceId, sourceId) as {
      total: number;
      unread: number;
      needsReply: number;
      pendingAnalysis: number;
      pendingEmbeddings: number;
    };

    const volume = conn
      .prepare(
        `SELECT date(ts / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM documents
         WHERE source_id = ? AND ts >= (strftime('%s','now','-90 days') * 1000)
         GROUP BY day ORDER BY day`,
      )
      .all(sourceId) as { day: string; n: number }[];

    const groupCounts = conn
      .prepare(`SELECT kind, COUNT(*) AS n FROM groups WHERE source_id = ? GROUP BY kind`)
      .all(sourceId) as { kind: string; n: number }[];

    const needsReplyQueue = conn
      .prepare(
        `SELECT d.id, d.title, d.from_email, d.ts, a.priority, a.summary, a.due_date
         FROM document_analysis a JOIN documents d ON d.id = a.document_id
         WHERE a.source_id = ? AND a.needs_reply = 1
         ORDER BY CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, d.ts DESC
         LIMIT 20`,
      )
      .all(sourceId);

    const syncState = conn.prepare(`SELECT * FROM sync_state WHERE source_id = ?`).get(sourceId);

    return {
      counts,
      volume,
      groupCounts,
      needsReplyQueue,
      syncState,
      graph: graphStats(sourceId),
      topPeople: topEntities(sourceId, "person", 8),
      topOrganizations: topEntities(sourceId, "organization", 8),
      topTopics: topEntities(sourceId, "topic", 8),
      ollama: await health(),
    };
  });
}
