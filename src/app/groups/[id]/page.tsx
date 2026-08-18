"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch, formatRelativeTime } from "@/lib/client/api";
import { CategoryChip } from "@/components/Chip";

type Member = {
  id: string;
  title: string | null;
  snippet: string | null;
  from_name: string | null;
  from_email: string | null;
  ts: number;
  category: string | null;
};

type GroupDetail = {
  id: string;
  label: string;
  summary: string | null;
  keywords: string[];
  size: number;
  members: Member[];
};

export default function GroupDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<GroupDetail>(`/api/groups/${id}`)
      .then(setGroup)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [id]);

  if (error) return <div className="card empty-state">{error}</div>;
  if (!group) return <span className="spinner" />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{group.label}</h1>
          <p className="page-sub">{group.summary ?? `${group.size} emails`}</p>
        </div>
        <Link href="/groups" className="btn btn-sm">
          ← All groups
        </Link>
      </div>

      {group.keywords.length > 0 && (
        <div className="flex gap-1 wrap" style={{ marginBottom: 16 }}>
          {group.keywords.map((k) => (
            <span key={k} className="chip chip-neutral">
              {k}
            </span>
          ))}
        </div>
      )}

      <div className="card" style={{ padding: 0 }}>
        <table className="table">
          <thead>
            <tr>
              <th>From</th>
              <th>Subject</th>
              <th>Category</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {group.members.map((m) => (
              <tr key={m.id} className="table-row-link">
                <td>
                  <Link href={`/inbox/${m.id}`}>{m.from_name || m.from_email}</Link>
                </td>
                <td>
                  <Link href={`/inbox/${m.id}`}>{m.title ?? "(no subject)"}</Link>
                  <div className="faint" style={{ fontSize: 12 }}>{m.snippet}</div>
                </td>
                <td>{m.category && <CategoryChip category={m.category} />}</td>
                <td className="faint">{formatRelativeTime(m.ts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
