import { withSource } from "@/lib/api";
import { topEntities } from "@/lib/graph/query";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "person";
  const limit = Number(url.searchParams.get("limit") ?? "10");
  return withSource((source) => topEntities(source.id, type, limit));
}
