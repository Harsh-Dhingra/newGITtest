import { db, newId, now } from "./db";

/**
 * A tiny in-process background job runner.
 *
 * This app runs as a single long-lived `next start` process on your own
 * machine (not serverless), so an in-memory registry of in-flight jobs is
 * enough to prevent duplicate runs — progress itself is persisted to the
 * `jobs` table so the UI can poll it across page loads, and each job's
 * actual resumability comes from the cursor it reads/writes in `sources`
 * or `sync_state` (see lib/pipeline.ts), not from this registry surviving
 * a restart.
 */

export type JobKind = "sync" | "enrich" | "embed" | "graph" | "cluster";
export type JobStatus = "running" | "done" | "error" | "cancelled";

export type JobRow = {
  id: string;
  source_id: string;
  kind: JobKind;
  status: JobStatus;
  total: number;
  done: number;
  message: string | null;
  error: string | null;
  started_at: number;
  finished_at: number | null;
};

export type JobContext = {
  sourceId: string;
  jobId: string;
  signal: AbortSignal;
  setProgress: (done: number, total?: number, message?: string) => void;
};

type Runner = (ctx: JobContext) => Promise<void>;

const inflight = new Map<string, AbortController>();

function key(sourceId: string, kind: JobKind): string {
  return `${sourceId}:${kind}`;
}

export function isRunning(sourceId: string, kind: JobKind): boolean {
  return inflight.has(key(sourceId, kind));
}

export class JobAlreadyRunningError extends Error {
  constructor(kind: JobKind) {
    super(`A "${kind}" job is already running for this account.`);
    this.name = "JobAlreadyRunningError";
  }
}

export function startJob(sourceId: string, kind: JobKind, run: Runner): JobRow {
  const k = key(sourceId, kind);
  if (inflight.has(k)) throw new JobAlreadyRunningError(kind);

  const id = newId("job");
  const startedAt = now();
  db()
    .prepare(
      `INSERT INTO jobs (id, source_id, kind, status, total, done, started_at) VALUES (?, ?, ?, 'running', 0, 0, ?)`,
    )
    .run(id, sourceId, kind, startedAt);

  const controller = new AbortController();
  inflight.set(k, controller);

  const setProgress = (done: number, total?: number, message?: string) => {
    db()
      .prepare(
        `UPDATE jobs SET done = ?, total = COALESCE(?, total), message = COALESCE(?, message) WHERE id = ?`,
      )
      .run(done, total ?? null, message ?? null, id);
  };

  run({ sourceId, jobId: id, signal: controller.signal, setProgress })
    .then(() => {
      db()
        .prepare(`UPDATE jobs SET status = 'done', finished_at = ? WHERE id = ?`)
        .run(now(), id);
    })
    .catch((err) => {
      const isAbort = controller.signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      db()
        .prepare(
          `UPDATE jobs SET status = ?, error = ?, finished_at = ? WHERE id = ?`,
        )
        .run(isAbort ? "cancelled" : "error", message, now(), id);
    })
    .finally(() => {
      inflight.delete(k);
    });

  return getJob(id)!;
}

export function cancelJob(sourceId: string, kind: JobKind): boolean {
  const controller = inflight.get(key(sourceId, kind));
  if (!controller) return false;
  controller.abort();
  return true;
}

export function cancelJobById(id: string): boolean {
  const job = getJob(id);
  if (!job) return false;
  return cancelJob(job.source_id, job.kind);
}

export function getJob(id: string): JobRow | undefined {
  return db().prepare(`SELECT * FROM jobs WHERE id = ?`).get(id) as JobRow | undefined;
}

export function latestJob(sourceId: string, kind: JobKind): JobRow | undefined {
  return db()
    .prepare(
      `SELECT * FROM jobs WHERE source_id = ? AND kind = ? ORDER BY started_at DESC LIMIT 1`,
    )
    .get(sourceId, kind) as JobRow | undefined;
}

export function listJobs(sourceId: string, limit = 20): JobRow[] {
  return db()
    .prepare(`SELECT * FROM jobs WHERE source_id = ? ORDER BY started_at DESC LIMIT ?`)
    .all(sourceId, limit) as JobRow[];
}
