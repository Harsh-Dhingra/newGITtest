import { NextResponse } from "next/server";
import { db, now } from "@/lib/db";
import { buildAuthUrl } from "@/lib/google";
import { missingConfig } from "@/lib/env";
import { randomId } from "@/lib/crypto";

export async function GET(request: Request) {
  const missing = missingConfig();
  if (missing.length > 0) {
    const url = new URL("/", request.url);
    url.searchParams.set("error", "not_configured");
    return NextResponse.redirect(url);
  }

  const state = randomId(24);
  db()
    .prepare(`INSERT INTO oauth_states (state, connector, created_at) VALUES (?, 'gmail', ?)`)
    .run(state, now());

  return NextResponse.redirect(buildAuthUrl(state));
}
