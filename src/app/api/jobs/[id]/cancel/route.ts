import { withSource } from "@/lib/api";
import { cancelJobById } from "@/lib/jobs";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withSource(() => ({ cancelled: cancelJobById(id) }));
}
