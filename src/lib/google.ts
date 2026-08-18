import { config } from "./env";
import { db, now } from "./db";
import { decrypt, encrypt, randomId } from "./crypto";

/**
 * Minimal Google OAuth 2.0 + Gmail REST client.
 *
 * Deliberately dependency-free: the whole surface we need is three OAuth
 * endpoints and a handful of Gmail endpoints, and owning them keeps the
 * refresh / re-consent behaviour explicit. This module knows about the
 * `sources` table (any connector's connected-account row); Gmail-specific
 * normalization lives in gmail-parse.ts and connectors/gmail.ts.
 */

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** Read-only Gmail plus the identity of the signed-in user. */
export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "openid",
];

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: config.google.redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline", // we want a refresh token
    prompt: "consent", // force it even on repeat authorisations
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
  id_token?: string;
};

export async function exchangeCodeForTokens(
  code: string,
): Promise<TokenResponse> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as TokenResponse;
}

async function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    throw new Error(
      `Token refresh failed (${res.status}): ${await res.text()}. Sign out and reconnect Gmail.`,
    );
  }
  return (await res.json()) as TokenResponse;
}

export type GoogleProfile = { email: string; name?: string };

export async function fetchUserInfo(accessToken: string): Promise<GoogleProfile> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`userinfo failed (${res.status})`);
  const data = (await res.json()) as { email: string; name?: string };
  return { email: data.email, name: data.name };
}

export type SourceRow = {
  id: string;
  connector: string;
  account_email: string;
  account_name: string | null;
  access_token_enc: string;
  refresh_token_enc: string | null;
  token_expires_at: number;
  cursor: string | null;
  status: string;
};

/** Insert or refresh the `sources` row for a Gmail account after OAuth. */
export function upsertGmailSource(
  profile: GoogleProfile,
  tokens: TokenResponse,
): SourceRow {
  const conn = db();
  const existing = conn
    .prepare(`SELECT * FROM sources WHERE connector = 'gmail' AND account_email = ?`)
    .get(profile.email) as SourceRow | undefined;

  const expiresAt = now() + tokens.expires_in * 1000;
  const accessEnc = encrypt(tokens.access_token);
  // Google only returns a refresh token on first consent — keep the old one.
  const refreshEnc = tokens.refresh_token
    ? encrypt(tokens.refresh_token)
    : (existing?.refresh_token_enc ?? null);

  if (existing) {
    conn
      .prepare(
        `UPDATE sources SET account_name = ?, access_token_enc = ?, refresh_token_enc = ?,
         token_expires_at = ?, scope = ?, status = 'connected', status_detail = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        profile.name ?? null,
        accessEnc,
        refreshEnc,
        expiresAt,
        tokens.scope ?? null,
        now(),
        existing.id,
      );
    return {
      ...existing,
      access_token_enc: accessEnc,
      refresh_token_enc: refreshEnc,
      token_expires_at: expiresAt,
      status: "connected",
    };
  }

  const id = randomId(12);
  conn
    .prepare(
      `INSERT INTO sources (id, connector, account_email, account_name, access_token_enc,
       refresh_token_enc, token_expires_at, scope, status, created_at, updated_at)
       VALUES (?, 'gmail', ?, ?, ?, ?, ?, ?, 'connected', ?, ?)`,
    )
    .run(
      id,
      profile.email,
      profile.name ?? null,
      accessEnc,
      refreshEnc,
      expiresAt,
      tokens.scope ?? null,
      now(),
      now(),
    );
  conn.prepare(`INSERT OR IGNORE INTO sync_state (source_id) VALUES (?)`).run(id);
  return {
    id,
    connector: "gmail",
    account_email: profile.email,
    account_name: profile.name ?? null,
    access_token_enc: accessEnc,
    refresh_token_enc: refreshEnc,
    token_expires_at: expiresAt,
    cursor: null,
    status: "connected",
  };
}

/** Returns a valid access token, refreshing (and persisting) when stale. */
export async function accessTokenFor(sourceId: string): Promise<string> {
  const conn = db();
  const row = conn
    .prepare(`SELECT * FROM sources WHERE id = ?`)
    .get(sourceId) as SourceRow | undefined;
  if (!row) throw new Error("Source not found — reconnect Gmail.");

  // Refresh a minute early to avoid racing the expiry.
  if (row.token_expires_at - 60_000 > now()) {
    return decrypt(row.access_token_enc);
  }
  if (!row.refresh_token_enc) {
    throw new Error(
      "Access token expired and no refresh token is stored. Disconnect and reconnect Gmail.",
    );
  }

  try {
    const refreshed = await refreshAccessToken(decrypt(row.refresh_token_enc));
    const expiresAt = now() + refreshed.expires_in * 1000;
    conn
      .prepare(
        `UPDATE sources SET access_token_enc = ?, token_expires_at = ?, status = 'connected',
         status_detail = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(encrypt(refreshed.access_token), expiresAt, now(), sourceId);
    return refreshed.access_token;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    conn
      .prepare(`UPDATE sources SET status = 'error', status_detail = ?, updated_at = ? WHERE id = ?`)
      .run(message, now(), sourceId);
    throw err;
  }
}

async function gmail<T>(
  sourceId: string,
  path: string,
  params?: Record<string, string | number | undefined>,
): Promise<T> {
  const token = await accessTokenFor(sourceId);
  const url = new URL(`${GMAIL_API}${path}`);
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Gmail ${path} failed (${res.status}): ${body.slice(0, 400)}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export type GmailListResponse = {
  messages?: { id: string; threadId: string }[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
};

export type GmailMessagePart = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailMessagePart[];
};

export type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  sizeEstimate?: number;
  payload?: GmailMessagePart;
};

export function listMessages(
  sourceId: string,
  opts: { query?: string; pageToken?: string; maxResults?: number },
): Promise<GmailListResponse> {
  return gmail<GmailListResponse>(sourceId, "/messages", {
    q: opts.query,
    pageToken: opts.pageToken,
    maxResults: opts.maxResults ?? 100,
  });
}

export function getMessage(
  sourceId: string,
  messageId: string,
): Promise<GmailMessage> {
  return gmail<GmailMessage>(sourceId, `/messages/${messageId}`, {
    format: "full",
  });
}

export function getProfile(sourceId: string) {
  return gmail<{ emailAddress: string; messagesTotal: number; historyId: string }>(
    sourceId,
    "/profile",
  );
}

export type GmailHistoryResponse = {
  history?: {
    messagesAdded?: { message: { id: string; threadId: string } }[];
  }[];
  nextPageToken?: string;
  historyId?: string;
};

/**
 * Incremental sync: only what changed since `startHistoryId`. Throws a 404
 * (surfaced via `.status`) when the id is older than Gmail's ~7-day window —
 * callers should fall back to a full `listMessages` resync in that case.
 */
export function listHistory(
  sourceId: string,
  startHistoryId: string,
  pageToken?: string,
): Promise<GmailHistoryResponse> {
  return gmail<GmailHistoryResponse>(sourceId, "/history", {
    startHistoryId,
    pageToken,
    historyTypes: "messageAdded",
    maxResults: 100,
  });
}
