import { NextResponse } from "next/server";
import { withSource } from "@/lib/api";
import { startJob, latestJob, JobAlreadyRunningError, type JobKind, type JobContext } from "@/lib/jobs";
import { syncSource } from "@/lib/pipeline";
import { enrichPendingDocuments } from "@/lib/ai/extract";
import { embedPendingDocuments } from "@/lib/ai/embed";
import { buildGraph } from "@/lib/graph/build";
import { runClustering } from "@/lib/cluster";

const RUNNERS: Record<JobKind, (ctx: JobContext) => Promise<void>> = {
  sync: syncSource,
  enrich: enrichPendingDocuments,
  embed: embedPendingDocuments,
  graph: buildGraph,
  cluster: runClustering,
};

function isJobKind(value: string): value is JobKind {
  return value in RUNNERS;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string }> },
) {
  const { kind } = await params;
  if (!isJobKind(kind)) return NextResponse.json({ error: "Unknown pipeline stage" }, { status: 404 });
  return withSource((source) => latestJob(source.id, kind) ?? null);
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ kind: string }> },
) {
  const { kind } = await params;
  if (!isJobKind(kind)) return NextResponse.json({ error: "Unknown pipeline stage" }, { status: 404 });

  return withSource((source) => {
    try {
      return startJob(source.id, kind, RUNNERS[kind]);
    } catch (err) {
      if (err instanceof JobAlreadyRunningError) {
        return latestJob(source.id, kind) ?? null;
      }
      throw err;
    }
  });
}
