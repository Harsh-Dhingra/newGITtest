"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/client/api";

type JobRow = {
  id: string;
  kind: string;
  status: "running" | "done" | "error" | "cancelled";
  total: number;
  done: number;
  message: string | null;
  error: string | null;
} | null;

const STAGES: { kind: string; label: string; hint: string }[] = [
  { kind: "sync", label: "Sync", hint: "Pull mail from Gmail" },
  { kind: "enrich", label: "Analyze", hint: "Categorize, summarize, extract entities" },
  { kind: "embed", label: "Embed", hint: "Compute semantic vectors" },
  { kind: "graph", label: "Build graph", hint: "Resolve entities, build edges" },
  { kind: "cluster", label: "Group", hint: "Cluster related emails" },
];

function StageRow({ kind, label, hint, onAnyDone }: { kind: string; label: string; hint: string; onAnyDone: () => void }) {
  const [job, setJob] = useState<JobRow>(null);
  const [loading, setLoading] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const poll = useCallback(async () => {
    try {
      const latest = await apiFetch<JobRow>(`/api/pipeline/${kind}`);
      setJob(latest);
      if (latest?.status !== "running" && pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
        if (latest?.status === "done") onAnyDone();
      }
    } catch {
      // transient — next tick retries
    }
  }, [kind, onAnyDone]);

  useEffect(() => {
    poll();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = async () => {
    setLoading(true);
    try {
      const started = await apiFetch<JobRow>(`/api/pipeline/${kind}`, { method: "POST" });
      setJob(started);
      if (started?.status === "running" && !pollRef.current) {
        pollRef.current = setInterval(poll, 1200);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const running = job?.status === "running";
  const pct = job && job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : running ? 4 : 0;

  return (
    <div className="list-item">
      <div className="flex space-between gap-2">
        <div>
          <div className="flex gap-1">
            <strong>{label}</strong>
            {running && <span className="spinner" />}
            {job?.status === "error" && <span className="chip chip-urgent">error</span>}
            {job?.status === "done" && <span className="chip chip-green">done</span>}
          </div>
          <div className="faint" style={{ fontSize: 12 }}>
            {job?.message ?? job?.error ?? hint}
          </div>
        </div>
        <button className="btn btn-sm" onClick={start} disabled={loading || running}>
          {running ? "Running…" : "Run"}
        </button>
      </div>
      {(running || (job && job.total > 0)) && (
        <div className="progress-track" style={{ marginTop: 8 }}>
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function PipelinePanel({ onAnyDone }: { onAnyDone?: () => void }) {
  return (
    <div className="card">
      <p className="section-title">Pipeline</p>
      {STAGES.map((s) => (
        <StageRow key={s.kind} {...s} onAnyDone={onAnyDone ?? (() => {})} />
      ))}
    </div>
  );
}
