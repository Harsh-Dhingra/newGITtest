"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch, formatRelativeTime } from "@/lib/client/api";
import { GraphCanvas, TYPE_COLORS } from "@/components/GraphCanvas";
import { EntityTypeChip } from "@/components/Chip";
import type { GraphNode, GraphEdge, EntityDetail } from "@/lib/graph/query";

const ALL_TYPES = Object.keys(TYPE_COLORS);

export default function GraphPage() {
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [types, setTypes] = useState<Set<string>>(new Set(ALL_TYPES));
  const [minWeight, setMinWeight] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [depth, setDepth] = useState(1);
  const [asOf, setAsOf] = useState<string>("");
  const [selected, setSelected] = useState<GraphNode | null>(null);
  const [detail, setDetail] = useState<EntityDetail | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const entityId = params.get("entityId");
    if (entityId) setFocusId(entityId);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (types.size < ALL_TYPES.length) params.set("types", [...types].join(","));
    if (minWeight > 0) params.set("minWeight", String(minWeight));
    if (asOf) params.set("asOf", String(new Date(asOf).getTime()));
    if (focusId) {
      params.set("entityId", focusId);
      params.set("depth", String(depth));
    }
    apiFetch<{ nodes: GraphNode[]; edges: GraphEdge[] }>(`/api/graph?${params.toString()}`)
      .then((data) => {
        setNodes(data.nodes);
        setEdges(data.edges);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [types, minWeight, asOf, focusId, depth]);

  useEffect(() => {
    load();
  }, [load]);

  const onNodeClick = useCallback((node: GraphNode) => {
    setSelected(node);
    apiFetch<EntityDetail>(`/api/graph/entities/${node.id}`).then(setDetail).catch(() => setDetail(null));
  }, []);

  const toggleType = (t: string) => {
    setTypes((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t);
      else next.add(t);
      return next;
    });
  };

  const searchMatch = useMemo(() => {
    if (!search.trim()) return null;
    return nodes.find((n) => n.name.toLowerCase().includes(search.trim().toLowerCase())) ?? null;
  }, [search, nodes]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Knowledge graph</h1>
          <p className="page-sub">
            {nodes.length} entities · {edges.length} connections
            {focusId && (
              <>
                {" "}
                ·{" "}
                <button
                  className="btn btn-sm"
                  style={{ marginLeft: 6 }}
                  onClick={() => {
                    setFocusId(null);
                    setSelected(null);
                    setDetail(null);
                  }}
                >
                  Clear focus
                </button>
              </>
            )}
          </p>
        </div>
        <div className="flex gap-1 wrap">
          <input
            className="input"
            style={{ width: 200 }}
            placeholder="Search entity…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchMatch) onNodeClick(searchMatch);
            }}
          />
          {focusId && (
            <select className="select" value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
              <option value={1}>1 hop</option>
              <option value={2}>2 hops</option>
              <option value={3}>3 hops</option>
            </select>
          )}
          <input
            className="input"
            type="date"
            style={{ width: 150 }}
            value={asOf}
            onChange={(e) => setAsOf(e.target.value)}
            title="Show the graph as of this date"
          />
          {asOf && (
            <button className="btn btn-sm" onClick={() => setAsOf("")}>
              Live
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-1 wrap" style={{ marginBottom: 14 }}>
        {ALL_TYPES.map((t) => (
          <button
            key={t}
            className="chip"
            style={{
              cursor: "pointer",
              border: `1px solid ${types.has(t) ? TYPE_COLORS[t] : "var(--border)"}`,
              color: types.has(t) ? TYPE_COLORS[t] : "var(--text-faint)",
              background: types.has(t) ? "transparent" : "var(--bg-elevated)",
            }}
            onClick={() => toggleType(t)}
          >
            {t}
          </button>
        ))}
        <div className="flex gap-1" style={{ marginLeft: 10 }}>
          <span className="faint" style={{ fontSize: 12 }}>
            Min weight
          </span>
          <input
            type="range"
            min={0}
            max={10}
            value={minWeight}
            onChange={(e) => setMinWeight(Number(e.target.value))}
          />
          <span className="faint mono" style={{ fontSize: 12 }}>
            {minWeight}
          </span>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: selected ? "1fr 320px" : "1fr", gap: 14 }}>
        <div className="card" style={{ height: 620, padding: 0, position: "relative", overflow: "hidden" }}>
          {loading && (
            <div style={{ position: "absolute", top: 14, left: 14, zIndex: 2 }}>
              <span className="spinner" />
            </div>
          )}
          {error && <div className="empty-state">{error}</div>}
          {!error && nodes.length === 0 && !loading && (
            <div className="empty-state">
              No graph yet — run Sync, Analyze and Build graph from the <Link href="/">Overview</Link> page.
            </div>
          )}
          {nodes.length > 0 && <GraphCanvas nodes={nodes} edges={edges} onNodeClick={onNodeClick} selectedId={selected?.id} />}
        </div>

        {selected && (
          <div className="card" style={{ height: 620, overflowY: "auto" }}>
            <div className="flex space-between gap-2" style={{ marginBottom: 6 }}>
              <strong>{selected.name}</strong>
              <EntityTypeChip type={selected.type} />
            </div>
            {selected.email && <div className="faint mono" style={{ fontSize: 12 }}>{selected.email}</div>}
            <div className="faint" style={{ fontSize: 12, marginBottom: 10 }}>
              Mentioned {selected.mentionCount}× · last seen {formatRelativeTime(selected.lastSeen)}
            </div>
            <button
              className="btn btn-sm"
              style={{ marginBottom: 14 }}
              onClick={() => {
                setFocusId(selected.id);
                setDepth(1);
              }}
            >
              Expand neighbours
            </button>

            {detail && detail.aliases.length > 0 && (
              <>
                <p className="section-title">Also known as</p>
                <p className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
                  {detail.aliases.map((a) => a.name).join(", ")}
                </p>
              </>
            )}

            {detail && (
              <>
                <p className="section-title">Connected to</p>
                {detail.neighbors.slice(0, 12).map((n) => (
                  <button
                    key={n.id}
                    className="list-item"
                    style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", color: "inherit", cursor: "pointer" }}
                    onClick={() => onNodeClick(n)}
                  >
                    <span style={{ color: TYPE_COLORS[n.type] }}>●</span> {n.name}
                  </button>
                ))}
                {detail.neighbors.length === 0 && <p className="faint">No connections yet</p>}

                <p className="section-title" style={{ marginTop: 14 }}>
                  Recent mentions
                </p>
                {detail.observations.slice(0, 8).map((o) => (
                  <div key={o.id} className="list-item">
                    <div className="faint" style={{ fontSize: 11 }}>{formatRelativeTime(o.ts)}</div>
                    <div style={{ fontSize: 12.5 }}>{o.text}</div>
                  </div>
                ))}

                <p className="section-title" style={{ marginTop: 14 }}>
                  Emails
                </p>
                {detail.documents.slice(0, 8).map((d) => (
                  <Link key={d.id} href={`/inbox/${d.id}`} className="list-item" style={{ display: "block", fontSize: 12.5 }}>
                    {d.title ?? "(no subject)"}
                  </Link>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
