import { NextResponse } from "next/server";
import { withSource } from "@/lib/api";
import { entityDetail } from "@/lib/graph/query";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withSource((source) => {
    const detail = entityDetail(source.id, id);
    if (!detail) {
      const err = new Error("Entity not found") as Error & { status?: number };
      err.status = 404;
      throw err;
    }
    return detail;
  });
}
