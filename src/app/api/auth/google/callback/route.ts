import { NextResponse } from "next/server";
import { db, now } from "@/lib/db";
import { exchangeCodeForTokens, fetchUserInfo, upsertGmailSource } from "@/lib/google";
import { createSession } from "@/lib/session";

const STATE_TTL_MS = 10 * 60 * 1000;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const fail = (reason: string) => {
    const dest = new URL("/", request.url);
    dest.searchParams.set("error", reason);
    return NextResponse.redirect(dest);
  };

  if (oauthError) return fail(oauthError);
  if (!code || !state) return fail("missing_code");

  const stored = db().prepare(`SELECT created_at FROM oauth_states WHERE state = ?`).get(state) as
    | { created_at: number }
    | undefined;
  db().prepare(`DELETE FROM oauth_states WHERE state = ?`).run(state); // one-time use
  if (!stored || now() - stored.created_at > STATE_TTL_MS) return fail("invalid_state");

  try {
    const tokens = await exchangeCodeForTokens(code);
    const profile = await fetchUserInfo(tokens.access_token);
    const source = upsertGmailSource(profile, tokens);
    await createSession(source.id);
  } catch (err) {
    console.error("Gmail OAuth callback failed:", err);
    return fail("oauth_failed");
  }

  return NextResponse.redirect(new URL("/", request.url));
}
