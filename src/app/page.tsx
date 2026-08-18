"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, formatRelativeTime } from "@/lib/client/api";
import { SetupStrip } from "@/components/SetupStrip";
import { PipelinePanel } from "@/components/PipelinePanel";
import { StatTile } from "@/components/StatTile";
import { PriorityChip } from "@/components/Chip";
import Link from "next/link";

type Stats = {
  counts: { total: number; unread: number; needsReply: number; pendingAnalysis: number; pendingEmbeddings: number };
  volume: { day: string; n: number }[];
  graph: { entities: number; edges: number; byType: Record<string, number> };
  groupCounts: { kind: string; n: number }[];
  needsReplyQueue: { id: string; title: string | null; from_email: string | null; priority: string; summary: string; due_date: string | null }[];
  topPeople: { id: string; name: string; mentionCount: number }[];
  topOrganizations: { id: string; name: string; mentionCount: number }[];
  topTopics: { id: string; name: string; mentionCount: number }[];
  ollama: { reachable: boolean };
};

function Sparkline({ points }: { points: { day: string; n: number }[] }) {
  if (points.length === 0) return <div className="faint">No mail synced yet</div>;
  const max = Math.max(...points.map((p) => p.n), 1);
  const w = 560;
  const h = 60;
  const step = w / Math.max(points.length - 1, 1);
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"} ${i * step} ${h - (p.n / max) * h}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none">
      <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} />
    </svg>
  );
}

function Leaderboard({ title, rows, href }: { title: string; rows: { id: string; name: string; mentionCount: number }[]; href: string }) {
  return (
    <div className="card">
      <p className="section-title">{title}</p>
      {rows.length === 0 && <p className="faint">Nothing yet</p>}
      {rows.map((r) => (
        <Link key={r.id} href={`${href}?entityId=${r.id}`} className="list-item flex space-between" style={{ display: "flex" }}>
          <span>{r.name}</span>
          <span className="faint mono">{r.mentionCount}</span>
        </Link>
      ))}
    </div>
  );
}

export default function OverviewPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<Stats>("/api/stats")
      .then((s) => {
        setStats(s);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-sub">Your inbox, understood locally.</p>
        </div>
      </div>

      <SetupStrip />

      {error && !stats && (
        <div className="card empty-state">
          <p>Connect Gmail to get started.</p>
          <a href="/api/auth/google/start" className="btn btn-primary" style={{ marginTop: 10 }}>
            Connect Gmail
          </a>
        </div>
      )}

      {stats && (
        <>
          <div className="grid grid-stats" style={{ marginBottom: 16 }}>
            <StatTile label="Emails" value={stats.counts.total} />
            <StatTile label="Unread" value={stats.counts.unread} />
            <StatTile label="Needs reply" value={stats.counts.needsReply} />
            <StatTile label="People" value={stats.graph.byType.person ?? 0} />
            <StatTile label="Organizations" value={stats.graph.byType.organization ?? 0} />
            <StatTile label="Topics" value={stats.graph.byType.topic ?? 0} />
            <StatTile label="Graph edges" value={stats.graph.edges} />
            <StatTile label="Semantic groups" value={stats.groupCounts.find((g) => g.kind === "semantic")?.n ?? 0} />
          </div>

          <div className="grid grid-2" style={{ marginBottom: 16 }}>
            <div className="card">
              <p className="section-title">Volume (last 90 days)</p>
              <Sparkline points={stats.volume} />
            </div>
            <PipelinePanel onAnyDone={load} />
          </div>

          <div className="grid grid-2" style={{ marginBottom: 16 }}>
            <div className="card">
              <p className="section-title">Needs reply</p>
              {stats.needsReplyQueue.length === 0 && <p className="faint">Nothing pending — nice.</p>}
              {stats.needsReplyQueue.map((d) => (
                <Link key={d.id} href={`/inbox/${d.id}`} className="list-item" style={{ display: "block" }}>
                  <div className="flex space-between gap-2">
                    <strong style={{ fontSize: 13 }}>{d.title ?? "(no subject)"}</strong>
                    <PriorityChip priority={d.priority} />
                  </div>
                  <div className="faint" style={{ fontSize: 12 }}>
                    {d.from_email} {d.due_date ? `· due ${d.due_date}` : ""}
                  </div>
                  <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                    {d.summary}
                  </div>
                </Link>
              ))}
            </div>

            <div className="flex-col gap-2">
              <Leaderboard title="Top people" rows={stats.topPeople} href="/graph" />
              <Leaderboard title="Top organizations" rows={stats.topOrganizations} href="/graph" />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
