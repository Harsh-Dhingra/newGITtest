import { withSource } from "@/lib/api";
import { graphSnapshot, neighborhood, graphStats } from "@/lib/graph/query";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const types = url.searchParams.get("types")?.split(",").filter(Boolean);
  const minWeight = url.searchParams.get("minWeight");
  const asOf = url.searchParams.get("asOf");
  const limit = url.searchParams.get("limit");
  const entityId = url.searchParams.get("entityId");
  const depth = url.searchParams.get("depth");
  const wantStats = url.searchParams.get("stats") === "1";

  const filters = {
    types,
    minWeight: minWeight ? Number(minWeight) : undefined,
    asOf: asOf ? Number(asOf) : undefined,
    limit: limit ? Number(limit) : undefined,
  };

  return withSource((source) => {
    const graph = entityId
      ? neighborhood(source.id, entityId, depth ? Number(depth) : 1, filters)
      : graphSnapshot(source.id, filters);
    return wantStats ? { ...graph, stats: graphStats(source.id) } : graph;
  });
}
