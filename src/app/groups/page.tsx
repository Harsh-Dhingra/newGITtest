"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/client/api";

type Group = { id: string; label: string; summary: string | null; keywords: string[]; size: number };

const KINDS = [
  { value: "semantic", label: "Semantic" },
  { value: "thread", label: "Thread" },
  { value: "domain", label: "Sender domain" },
  { value: "category", label: "Category" },
];

export default function GroupsPage() {
  const [kind, setKind] = useState("semantic");
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiFetch<Group[]>(`/api/groups?kind=${kind}`)
      .then((g) => {
        setGroups(g);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [kind]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Groups</h1>
          <p className="page-sub">Emails clustered by what they&apos;re actually about.</p>
        </div>
        <div className="flex gap-1">
          {KINDS.map((k) => (
            <button
              key={k.value}
              className="chip"
              style={{
                cursor: "pointer",
                border: `1px solid ${kind === k.value ? "var(--accent)" : "var(--border)"}`,
                color: kind === k.value ? "var(--accent)" : "var(--text-muted)",
              }}
              onClick={() => setKind(k.value)}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      {loading && <span className="spinner" />}
      {error && <div className="card empty-state">{error}</div>}
      {!loading && !error && groups.length === 0 && (
        <div className="card empty-state">
          No {kind} groups yet — run the Group step from the Overview pipeline.
        </div>
      )}

      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
        {groups.map((g) => (
          <Link key={g.id} href={`/groups/${g.id}`} className="card">
            <div className="flex space-between gap-2">
              <strong style={{ fontSize: 14 }}>{g.label}</strong>
              <span className="chip chip-neutral">{g.size}</span>
            </div>
            {g.summary && <p className="muted" style={{ fontSize: 12.5, margin: "6px 0" }}>{g.summary}</p>}
            <div className="flex gap-1 wrap" style={{ marginTop: 8 }}>
              {g.keywords.slice(0, 4).map((k) => (
                <span key={k} className="chip chip-neutral">
                  {k}
                </span>
              ))}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
