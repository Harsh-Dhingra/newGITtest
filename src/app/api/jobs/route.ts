import { withSource } from "@/lib/api";
import { listJobs } from "@/lib/jobs";

export async function GET() {
  return withSource((source) => listJobs(source.id));
}
