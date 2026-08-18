import { NextResponse } from "next/server";
import { isConfigured, missingConfig } from "@/lib/env";
import { health } from "@/lib/ollama";
import { currentSource } from "@/lib/session";

/** Unauthenticated health check — powers the setup strip before Gmail is even connected. */
export async function GET() {
  const [ollama, source] = await Promise.all([health(), currentSource()]);
  return NextResponse.json({
    configured: isConfigured(),
    missing: missingConfig(),
    ollama,
    connected: !!source,
  });
}
