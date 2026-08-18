"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, formatRelativeTime } from "@/lib/client/api";
import { CategoryChip, PriorityChip } from "@/components/Chip";
import { CATEGORIES, PRIORITIES } from "@/lib/ai/schemas";

type Row = {
  id: string;
  title: string | null;
  snippet: string | null;
  from_name: string | null;
  from_email: string | null;
  ts: number;
  is_unread: number;
  category: string | null;
  priority: string | null;
  needs_reply: number | null;
};

const PAGE_SIZE = 40;

export default function InboxPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [needsReply, setNeedsReply] = useState(false);
  const [q, setQ] = useState("");
  const [qInput, setQInput] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (category) params.set("category", category);
    if (priority) params.set("priority", priority);
    if (needsReply) params.set("needsReply", "1");
    if (q) params.set("q", q);
    apiFetch<{ documents: Row[]; total: number }>(`/api/inbox?${params.toString()}`)
      .then((data) => {
        setRows(data.documents);
        setTotal(data.total);
      })
      .finally(() => setLoading(false));
  }, [category, priority, needsReply, q, offset]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setOffset(0);
  }, [category, priority, needsReply, q]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Inbox</h1>
          <p className="page-sub">{total} emails</p>
        </div>
      </div>

      <div className="flex gap-1 wrap" style={{ marginBottom: 14 }}>
        <input
          className="input"
          style={{ width: 240 }}
          placeholder="Search subject & body…"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setQ(qInput)}
        />
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select className="select" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">All priorities</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <label className="flex gap-1" style={{ fontSize: 13 }}>
          <input type="checkbox" checked={needsReply} onChange={(e) => setNeedsReply(e.target.checked)} />
          Needs reply
        </label>
      </div>

      <div className="card" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>From</th>
              <th>Subject</th>
              <th>Category</th>
              <th>Priority</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="table-row-link">
                <td style={{ fontWeight: r.is_unread ? 700 : 400 }}>
                  <Link href={`/inbox/${r.id}`}>{r.from_name || r.from_email || "(unknown)"}</Link>
                </td>
                <td>
                  <Link href={`/inbox/${r.id}`} style={{ fontWeight: r.is_unread ? 700 : 400 }}>
                    {r.title ?? "(no subject)"}
                  </Link>
                  <div className="faint" style={{ fontSize: 12 }}>{r.snippet}</div>
                </td>
                <td>{r.category && <CategoryChip category={r.category} />}</td>
                <td>{r.priority && <PriorityChip priority={r.priority} />}</td>
                <td className="faint">{formatRelativeTime(r.ts)}</td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-state">
                  No emails match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex space-between" style={{ marginTop: 14 }}>
        <button className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
          ← Prev
        </button>
        <span className="faint" style={{ fontSize: 12 }}>
          {total === 0 ? 0 : offset + 1}–{Math.min(offset + PAGE_SIZE, total)} of {total}
        </span>
        <button className="btn btn-sm" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
          Next →
        </button>
      </div>
    </div>
  );
}
