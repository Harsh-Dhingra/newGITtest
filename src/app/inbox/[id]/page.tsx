"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, formatRelativeTime } from "@/lib/client/api";
import { CategoryChip, EntityTypeChip, PriorityChip } from "@/components/Chip";

type Detail = {
  document: {
    id: string;
    title: string | null;
    body: string | null;
    snippet: string | null;
    from_name: string | null;
    from_email: string | null;
    to_json: string;
    ts: number;
  };
  analysis: {
    category: string;
    priority: string;
    sentiment: string;
    summary: string;
    action_items_json: string;
    due_date: string | null;
    needs_reply: number;
  } | null;
  entities: { id: string; type: string; name: string; email: string | null }[];
  thread: { id: string; title: string | null; from_name: string | null; from_email: string | null; ts: number; snippet: string | null }[];
  similar: { id: string; title: string | null; ts: number; score: number }[];
  groups: { id: string; label: string; kind: string }[];
};

export default function EmailDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Detail>(`/api/inbox/${id}`)
      .then(setDetail)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [id]);

  if (error) return <div className="card empty-state">{error}</div>;
  if (!detail) return <span className="spinner" />;

  const { document, analysis, entities, thread, similar, groups } = detail;
  const actionItems: string[] = analysis ? JSON.parse(analysis.action_items_json) : [];
  const to: { name: string; email: string }[] = JSON.parse(document.to_json || "[]");

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{document.title ?? "(no subject)"}</h1>
          <p className="page-sub">
            From {document.from_name || document.from_email} · to {to.map((t) => t.name || t.email).join(", ")} ·{" "}
            {formatRelativeTime(document.ts)}
          </p>
        </div>
        <Link href="/inbox" className="btn btn-sm">
          ← Inbox
        </Link>
      </div>

      <div className="grid grid-2">
        <div className="flex-col gap-2">
          {analysis && (
            <div className="card">
              <div className="flex gap-1 wrap" style={{ marginBottom: 10 }}>
                <CategoryChip category={analysis.category} />
                <PriorityChip priority={analysis.priority} />
                <span className="chip chip-neutral">{analysis.sentiment}</span>
                {!!analysis.needs_reply && <span className="chip chip-urgent">needs reply</span>}
                {analysis.due_date && <span className="chip chip-neutral">due {analysis.due_date}</span>}
              </div>
              <p style={{ margin: 0 }}>{analysis.summary}</p>
              {actionItems.length > 0 && (
                <>
                  <p className="section-title" style={{ marginTop: 14 }}>
                    Action items
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {actionItems.map((a, i) => (
                      <li key={i} style={{ fontSize: 13, marginBottom: 4 }}>
                        {a}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <div className="card">
            <p className="section-title">Email</p>
            <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.6 }}>
              {document.body || document.snippet || "(empty)"}
            </div>
          </div>

          {thread.length > 0 && (
            <div className="card">
              <p className="section-title">Thread ({thread.length})</p>
              {thread.map((t) => (
                <Link key={t.id} href={`/inbox/${t.id}`} className="list-item" style={{ display: "block" }}>
                  <div className="flex space-between">
                    <span style={{ fontSize: 12.5 }}>{t.from_name || t.from_email}</span>
                    <span className="faint" style={{ fontSize: 11 }}>{formatRelativeTime(t.ts)}</span>
                  </div>
                  <div className="faint" style={{ fontSize: 12 }}>{t.snippet}</div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="flex-col gap-2">
          {entities.length > 0 && (
            <div className="card">
              <p className="section-title">Entities</p>
              {entities.map((e) => (
                <Link
                  key={e.id}
                  href={`/graph?entityId=${e.id}`}
                  className="list-item flex space-between"
                  style={{ display: "flex" }}
                >
                  <span>{e.name}</span>
                  <EntityTypeChip type={e.type} />
                </Link>
              ))}
            </div>
          )}

          {groups.length > 0 && (
            <div className="card">
              <p className="section-title">In groups</p>
              {groups.map((g) => (
                <Link key={g.id} href={`/groups/${g.id}`} className="list-item" style={{ display: "block", fontSize: 13 }}>
                  {g.label} <span className="faint">({g.kind})</span>
                </Link>
              ))}
            </div>
          )}

          {similar.length > 0 && (
            <div className="card">
              <p className="section-title">Similar emails</p>
              {similar.map((s) => (
                <Link key={s.id} href={`/inbox/${s.id}`} className="list-item" style={{ display: "block", fontSize: 13 }}>
                  {s.title ?? "(no subject)"}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
