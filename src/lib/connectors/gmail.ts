import type { Connector, NormalizedDocument, SyncPage } from "./types";
import {
  SCOPES,
  buildAuthUrl,
  exchangeCodeForTokens,
  fetchUserInfo,
  getMessage,
  getProfile,
  listHistory,
  listMessages,
} from "../google";
import { parseMessage } from "../gmail-parse";
import { mapWithConcurrency } from "../concurrency";

/** How many full messages to fetch (and how many history entries to page) per sync round. */
const PAGE_SIZE = 25;
const FETCH_CONCURRENCY = 5;

type BackfillCursor = { mode: "backfill"; pageToken?: string; baselineHistoryId: string };
type IncrementalCursor = { mode: "incremental"; historyId: string; pageToken?: string };
type GmailCursor = BackfillCursor | IncrementalCursor;

function parseCursor(raw: string | null): GmailCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as GmailCursor;
    if (parsed.mode === "backfill" || parsed.mode === "incremental") return parsed;
  } catch {
    // fall through
  }
  return null;
}

function normalize(msg: Awaited<ReturnType<typeof getMessage>>): NormalizedDocument {
  const parsed = parseMessage(msg);
  return {
    externalId: parsed.id,
    kind: "email",
    threadKey: parsed.threadId,
    title: parsed.subject,
    body: parsed.bodyText,
    snippet: parsed.snippet,
    from: parsed.from,
    to: parsed.to,
    cc: parsed.cc,
    labels: parsed.labels,
    isUnread: parsed.isUnread,
    ts: parsed.internalDate,
    sizeEstimate: parsed.sizeEstimate,
  };
}

async function fetchAndNormalize(sourceId: string, ids: string[]): Promise<NormalizedDocument[]> {
  const docs = await mapWithConcurrency(ids, FETCH_CONCURRENCY, (id) => getMessage(sourceId, id));
  return docs.map(normalize);
}

async function runBackfill(sourceId: string, cursor: BackfillCursor): Promise<SyncPage> {
  const page = await listMessages(sourceId, {
    pageToken: cursor.pageToken,
    maxResults: PAGE_SIZE,
  });
  const ids = (page.messages ?? []).map((m) => m.id);
  const documents = await fetchAndNormalize(sourceId, ids);

  if (page.nextPageToken) {
    return {
      documents,
      nextCursor: JSON.stringify({
        mode: "backfill",
        pageToken: page.nextPageToken,
        baselineHistoryId: cursor.baselineHistoryId,
      } satisfies BackfillCursor),
      done: false,
    };
  }
  // Backfill exhausted — switch to incremental sync from the historyId we
  // captured before starting, so nothing that arrived mid-backfill is missed.
  return {
    documents,
    nextCursor: JSON.stringify({
      mode: "incremental",
      historyId: cursor.baselineHistoryId,
    } satisfies IncrementalCursor),
    done: true,
  };
}

async function runIncremental(sourceId: string, cursor: IncrementalCursor): Promise<SyncPage> {
  let history;
  try {
    history = await listHistory(sourceId, cursor.historyId, cursor.pageToken);
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 404) {
      // Cursor too old (Gmail keeps ~7 days of history) — fall back to a
      // fresh backfill; documents already stored are deduped on upsert.
      const profile = await getProfile(sourceId);
      return runBackfill(sourceId, { mode: "backfill", baselineHistoryId: profile.historyId });
    }
    throw err;
  }

  const ids = Array.from(
    new Set(
      (history.history ?? []).flatMap((h) => (h.messagesAdded ?? []).map((m) => m.message.id)),
    ),
  );
  const documents = await fetchAndNormalize(sourceId, ids);
  const latestHistoryId = history.historyId ?? cursor.historyId;

  if (history.nextPageToken) {
    return {
      documents,
      nextCursor: JSON.stringify({
        mode: "incremental",
        historyId: cursor.historyId,
        pageToken: history.nextPageToken,
      } satisfies IncrementalCursor),
      done: false,
    };
  }
  return {
    documents,
    nextCursor: JSON.stringify({ mode: "incremental", historyId: latestHistoryId } satisfies IncrementalCursor),
    done: true,
  };
}

export const gmailConnector: Connector = {
  id: "gmail",
  displayName: "Gmail",
  scopes: SCOPES,

  buildAuthUrl,

  async exchangeCode(code: string) {
    const tokens = await exchangeCodeForTokens(code);
    const profile = await fetchUserInfo(tokens.access_token);
    return {
      profile,
      tokens: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresInSec: tokens.expires_in,
        scope: tokens.scope,
      },
    };
  },

  async fetchPage(sourceId: string, cursorRaw: string | null): Promise<SyncPage> {
    const cursor = parseCursor(cursorRaw);
    if (!cursor) {
      const profile = await getProfile(sourceId);
      return runBackfill(sourceId, { mode: "backfill", baselineHistoryId: profile.historyId });
    }
    return cursor.mode === "backfill" ? runBackfill(sourceId, cursor) : runIncremental(sourceId, cursor);
  },
};
