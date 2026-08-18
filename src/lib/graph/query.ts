import { db } from "./../db";

export type GraphNode = {
  id: string;
  type: string;
  name: string;
  email: string | null;
  mentionCount: number;
  firstSeen: number;
  lastSeen: number;
};

export type GraphEdge = {
  id: string;
  srcId: string;
  dstId: string;
  type: string;
  weight: number;
  validFrom: number;
  validTo: number | null;
};

export type GraphFilters = {
  types?: string[];
  minWeight?: number;
  asOf?: number; // epoch ms — bi-temporal "as of" view
  limit?: number;
};

function validityClause(asOf?: number): { sql: string; params: number[] } {
  if (asOf === undefined) return { sql: "e.valid_to IS NULL", params: [] };
  return { sql: "e.valid_from <= ? AND (e.valid_to IS NULL OR e.valid_to > ?)", params: [asOf, asOf] };
}

function rowToNode(row: {
  id: string;
  type: string;
  name: string;
  email: string | null;
  mention_count: number;
  first_seen: number;
  last_seen: number;
}): GraphNode {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    email: row.email,
    mentionCount: row.mention_count,
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
  };
}

function rowToEdge(row: {
  id: string;
  src_id: string;
  dst_id: string;
  type: string;
  weight: number;
  valid_from: number;
  valid_to: number | null;
}): GraphEdge {
  return {
    id: row.id,
    srcId: row.src_id,
    dstId: row.dst_id,
    type: row.type,
    weight: row.weight,
    validFrom: row.valid_from,
    validTo: row.valid_to,
  };
}

function isMergedAway(sourceId: string): Set<string> {
  const rows = db()
    .prepare(`SELECT alias_id FROM entity_aliases WHERE source_id = ?`)
    .all(sourceId) as { alias_id: string }[];
  return new Set(rows.map((r) => r.alias_id));
}

/** The default Graph page view: the most-mentioned entities and the live edges between them. */
export function graphSnapshot(sourceId: string, filters: GraphFilters = {}): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const conn = db();
  const merged = isMergedAway(sourceId);
  const limit = filters.limit ?? 300;
  const types = filters.types?.length ? filters.types : null;

  const nodeRows = conn
    .prepare(
      `SELECT * FROM entities WHERE source_id = ? ${types ? `AND type IN (${types.map(() => "?").join(",")})` : ""}
       ORDER BY mention_count DESC LIMIT ?`,
    )
    .all(sourceId, ...(types ?? []), limit * 2) as Parameters<typeof rowToNode>[0][];
  const nodes = nodeRows.filter((r) => !merged.has(r.id)).slice(0, limit).map(rowToNode);
  const nodeIds = new Set(nodes.map((n) => n.id));
  if (nodeIds.size === 0) return { nodes: [], edges: [] };

  const { sql: validSql, params: validParams } = validityClause(filters.asOf);
  const placeholders = Array.from(nodeIds)
    .map(() => "?")
    .join(",");
  const edgeRows = conn
    .prepare(
      `SELECT e.* FROM edges e WHERE e.source_id = ? AND ${validSql}
       AND e.src_id IN (${placeholders}) AND e.dst_id IN (${placeholders})
       AND e.weight >= ?`,
    )
    .all(sourceId, ...validParams, ...nodeIds, ...nodeIds, filters.minWeight ?? 0) as Parameters<
    typeof rowToEdge
  >[0][];

  return { nodes, edges: edgeRows.map(rowToEdge) };
}

/** BFS out to `depth` hops from one entity, following live edges in either direction. */
export function neighborhood(
  sourceId: string,
  entityId: string,
  depth = 1,
  filters: GraphFilters = {},
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const conn = db();
  const { sql: validSql, params: validParams } = validityClause(filters.asOf);

  const reachRows = conn
    .prepare(
      `WITH RECURSIVE reach(entity_id, depth) AS (
        SELECT ? AS entity_id, 0 AS depth
        UNION
        SELECT CASE WHEN e.src_id = r.entity_id THEN e.dst_id ELSE e.src_id END, r.depth + 1
        FROM edges e
        JOIN reach r ON (e.src_id = r.entity_id OR e.dst_id = r.entity_id)
        WHERE e.source_id = ? AND ${validSql} AND r.depth < ?
      )
      SELECT DISTINCT entity_id FROM reach`,
    )
    .all(entityId, sourceId, ...validParams, depth) as { entity_id: string }[];

  const merged = isMergedAway(sourceId);
  const ids = reachRows.map((r) => r.entity_id).filter((id) => !merged.has(id));
  if (ids.length === 0) return { nodes: [], edges: [] };

  const placeholders = ids.map(() => "?").join(",");
  const nodes = (
    conn.prepare(`SELECT * FROM entities WHERE id IN (${placeholders})`).all(...ids) as Parameters<
      typeof rowToNode
    >[0][]
  ).map(rowToNode);

  const edgeRows = conn
    .prepare(
      `SELECT e.* FROM edges e WHERE e.source_id = ? AND ${validSql}
       AND e.src_id IN (${placeholders}) AND e.dst_id IN (${placeholders})
       AND e.weight >= ?`,
    )
    .all(sourceId, ...validParams, ...ids, ...ids, filters.minWeight ?? 0) as Parameters<typeof rowToEdge>[0][];

  return { nodes, edges: edgeRows.map(rowToEdge) };
}

export function topEntities(sourceId: string, type: string, limit = 10): GraphNode[] {
  const merged = isMergedAway(sourceId);
  const rows = db()
    .prepare(
      `SELECT * FROM entities WHERE source_id = ? AND type = ? ORDER BY mention_count DESC LIMIT ?`,
    )
    .all(sourceId, type, limit * 2) as Parameters<typeof rowToNode>[0][];
  return rows.filter((r) => !merged.has(r.id)).slice(0, limit).map(rowToNode);
}

export type EntityDetail = {
  entity: GraphNode;
  aliases: { id: string; name: string }[];
  observations: { id: string; text: string; ts: number; documentId: string }[];
  documents: { id: string; title: string | null; ts: number }[];
  neighbors: GraphNode[];
};

export function entityDetail(sourceId: string, entityId: string): EntityDetail | null {
  const conn = db();
  const row = conn
    .prepare(`SELECT * FROM entities WHERE id = ? AND source_id = ?`)
    .get(entityId, sourceId) as Parameters<typeof rowToNode>[0] | undefined;
  if (!row) return null;

  const aliasRows = conn
    .prepare(
      `SELECT en.id, en.name FROM entity_aliases al JOIN entities en ON en.id = al.alias_id
       WHERE al.canonical_id = ?`,
    )
    .all(entityId) as { id: string; name: string }[];

  const observationRows = conn
    .prepare(
      `SELECT id, text, ts, document_id AS documentId FROM observations
       WHERE entity_id = ? ORDER BY ts DESC LIMIT 50`,
    )
    .all(entityId) as { id: string; text: string; ts: number; documentId: string }[];

  const documentRows = conn
    .prepare(
      `SELECT DISTINCT d.id, d.title, d.ts FROM documents d
       JOIN participants p ON p.document_id = d.id
       WHERE p.entity_id = ? ORDER BY d.ts DESC LIMIT 50`,
    )
    .all(entityId) as { id: string; title: string | null; ts: number }[];

  const { nodes: neighborNodes } = neighborhood(sourceId, entityId, 1);

  return {
    entity: rowToNode(row),
    aliases: aliasRows,
    observations: observationRows,
    documents: documentRows,
    neighbors: neighborNodes.filter((n) => n.id !== entityId),
  };
}

export function graphStats(sourceId: string): { entities: number; edges: number; byType: Record<string, number> } {
  const conn = db();
  const merged = isMergedAway(sourceId);
  const rows = conn
    .prepare(`SELECT id, type FROM entities WHERE source_id = ?`)
    .all(sourceId) as { id: string; type: string }[];
  const live = rows.filter((r) => !merged.has(r.id));
  const byType: Record<string, number> = {};
  for (const r of live) byType[r.type] = (byType[r.type] ?? 0) + 1;
  const edgeCount = (
    conn
      .prepare(`SELECT COUNT(*) AS n FROM edges WHERE source_id = ? AND valid_to IS NULL`)
      .get(sourceId) as { n: number }
  ).n;
  return { entities: live.length, edges: edgeCount, byType };
}
