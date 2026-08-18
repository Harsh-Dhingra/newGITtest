import { db, now } from "./db";
import type { NormalizedDocument } from "./connectors/types";

/**
 * Persists documents a connector produced: the document row, its FTS entry,
 * and its participant rows (from/to/cc). Entity resolution (see
 * lib/graph/build.ts) backfills `participants.entity_id` afterwards.
 */
export function upsertDocuments(sourceId: string, docs: NormalizedDocument[]): number {
  const conn = db();

  const insertDoc = conn.prepare(`
    INSERT INTO documents (
      id, source_id, external_id, kind, thread_key, title, body, snippet,
      from_name, from_email, to_json, cc_json, labels_json, is_unread, ts,
      size_estimate, created_at
    ) VALUES (@id, @source_id, @external_id, @kind, @thread_key, @title, @body, @snippet,
      @from_name, @from_email, @to_json, @cc_json, @labels_json, @is_unread, @ts,
      @size_estimate, @created_at)
    ON CONFLICT(source_id, external_id) DO UPDATE SET
      title = excluded.title, body = excluded.body, snippet = excluded.snippet,
      labels_json = excluded.labels_json, is_unread = excluded.is_unread
  `);
  const deleteFts = conn.prepare(`DELETE FROM documents_fts WHERE document_id = ?`);
  const insertFts = conn.prepare(
    `INSERT INTO documents_fts (document_id, title, body, from_email) VALUES (?, ?, ?, ?)`,
  );
  const deleteParticipants = conn.prepare(`DELETE FROM participants WHERE document_id = ?`);
  const insertParticipant = conn.prepare(
    `INSERT OR IGNORE INTO participants (document_id, name, email, role) VALUES (?, ?, ?, ?)`,
  );

  const insertAll = conn.transaction((items: NormalizedDocument[]) => {
    for (const doc of items) {
      const id = `${sourceId}:${doc.externalId}`;
      insertDoc.run({
        id,
        source_id: sourceId,
        external_id: doc.externalId,
        kind: doc.kind,
        thread_key: doc.threadKey,
        title: doc.title,
        body: doc.body,
        snippet: doc.snippet,
        from_name: doc.from?.name ?? null,
        from_email: doc.from?.email ?? null,
        to_json: JSON.stringify(doc.to),
        cc_json: JSON.stringify(doc.cc),
        labels_json: JSON.stringify(doc.labels),
        is_unread: doc.isUnread ? 1 : 0,
        ts: doc.ts,
        size_estimate: doc.sizeEstimate,
        created_at: now(),
      });

      deleteFts.run(id);
      insertFts.run(id, doc.title, doc.body, doc.from?.email ?? "");

      deleteParticipants.run(id);
      if (doc.from) insertParticipant.run(id, doc.from.name, doc.from.email, "from");
      for (const to of doc.to) insertParticipant.run(id, to.name, to.email, "to");
      for (const cc of doc.cc) insertParticipant.run(id, cc.name, cc.email, "cc");
    }
  });

  insertAll(docs);
  return docs.length;
}

export type DocumentRow = {
  id: string;
  source_id: string;
  external_id: string;
  kind: string;
  thread_key: string;
  title: string | null;
  body: string | null;
  snippet: string | null;
  from_name: string | null;
  from_email: string | null;
  to_json: string;
  cc_json: string;
  labels_json: string;
  is_unread: number;
  ts: number;
  size_estimate: number;
};

export function getDocument(documentId: string): DocumentRow | undefined {
  return db()
    .prepare(`SELECT * FROM documents WHERE id = ?`)
    .get(documentId) as DocumentRow | undefined;
}
