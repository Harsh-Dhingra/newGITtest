import { NextResponse } from "next/server";
import { requireSource, type CurrentSource } from "./session";

/** Uniform JSON error shape for every API route in this app. */
export function jsonError(err: unknown): NextResponse {
  const status = (err as { status?: number })?.status ?? 500;
  const message = err instanceof Error ? err.message : String(err);
  return NextResponse.json({ error: message }, { status });
}

/** Requires a signed-in session, then runs `fn` and wraps the result/error as JSON. */
export async function withSource<T>(
  fn: (source: CurrentSource) => Promise<T> | T,
): Promise<NextResponse> {
  try {
    const source = await requireSource();
    const data = await fn(source);
    return NextResponse.json(data ?? {});
  } catch (err) {
    return jsonError(err);
  }
}
