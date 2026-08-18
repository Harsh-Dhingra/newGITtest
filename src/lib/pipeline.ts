import { db, now } from "./db";
import { getConnector } from "./connectors/registry";
import { upsertDocuments } from "./documents";
import type { JobContext } from "./jobs";

/**
 * Job runner entry point: pages through a connector's `fetchPage` until it
 * reports `done`, persisting documents and advancing `sources.cursor` after
 * every page. Because the cursor is durable, an interrupted sync just picks
 * up where it left off on the next run — no separate resume bookkeeping.
 */
export async function syncSource(ctx: JobContext): Promise<void> {
  const source = db()
    .prepare(`SELECT connector, cursor FROM sources WHERE id = ?`)
    .get(ctx.sourceId) as { connector: string; cursor: string | null } | undefined;
  if (!source) throw new Error("Source not found");

  const connector = getConnector(source.connector);
  let cursor = source.cursor;
  let totalFetched = 0;
  let pageCount = 0;

  ctx.setProgress(0, 0, "Starting sync…");

  while (!ctx.signal.aborted) {
    const page = await connector.fetchPage(ctx.sourceId, cursor);
    if (page.documents.length > 0) {
      upsertDocuments(ctx.sourceId, page.documents);
      totalFetched += page.documents.length;
    }

    cursor = page.nextCursor;
    db()
      .prepare(`UPDATE sources SET cursor = ?, updated_at = ? WHERE id = ?`)
      .run(cursor, now(), ctx.sourceId);

    pageCount += 1;
    ctx.setProgress(totalFetched, undefined, `Synced ${totalFetched} emails (page ${pageCount})…`);

    if (page.done) break;
  }

  db()
    .prepare(
      `UPDATE sync_state SET last_synced_at = ?, total_synced = total_synced + ? WHERE source_id = ?`,
    )
    .run(now(), totalFetched, ctx.sourceId);
  ctx.setProgress(totalFetched, totalFetched, `Synced ${totalFetched} emails`);
}
