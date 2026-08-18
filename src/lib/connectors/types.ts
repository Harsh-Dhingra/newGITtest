/**
 * The connector contract every mail/calendar/chat source implements.
 * Gmail is the only implementation today (see ./gmail.ts); the interface
 * is what lets a second connector be added without touching the pipeline,
 * the graph builder, or the UI.
 */

export type Address = { name: string; email: string };

/** What a connector turns its native item into — source-agnostic. */
export type NormalizedDocument = {
  externalId: string; // connector's native id, unique within the source
  kind: string; // "email" today; "event" | "message" for future connectors
  threadKey: string;
  title: string;
  body: string;
  snippet: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  labels: string[];
  isUnread: boolean;
  ts: number; // epoch ms
  sizeEstimate: number;
};

export type ConnectorProfile = { email: string; name?: string };

export type OAuthTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresInSec: number;
  scope?: string;
};

export type SyncPage = {
  documents: NormalizedDocument[];
  /** Cursor to resume from on the next call; null once the source is fully synced. */
  nextCursor: string | null;
  /** True once this page was the last one available right now. */
  done: boolean;
};

export interface Connector {
  readonly id: string;
  readonly displayName: string;
  readonly scopes: string[];

  buildAuthUrl(state: string): string;
  exchangeCode(
    code: string,
  ): Promise<{ profile: ConnectorProfile; tokens: OAuthTokens }>;

  /**
   * Fetch one page of documents starting from `cursor` (null = from the
   * beginning). Connectors decide their own pagination/cursor semantics
   * (e.g. Gmail alternates between a page token for the initial backfill
   * and a historyId for incremental syncs).
   */
  fetchPage(sourceId: string, cursor: string | null): Promise<SyncPage>;
}
