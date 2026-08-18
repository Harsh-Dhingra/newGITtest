import { NextResponse } from "next/server";
import { currentSource } from "@/lib/session";
import { isConfigured, missingConfig } from "@/lib/env";

export async function GET() {
  const source = await currentSource();
  return NextResponse.json({
    configured: isConfigured(),
    missing: missingConfig(),
    source,
  });
}
