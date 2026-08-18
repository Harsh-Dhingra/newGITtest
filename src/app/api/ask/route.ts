import { withSource } from "@/lib/api";
import { answerQuestion } from "@/lib/retrieval";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { question?: string };
  const question = body.question?.trim();
  if (!question) {
    return withSource(() => {
      const err = new Error("A question is required") as Error & { status?: number };
      err.status = 400;
      throw err;
    });
  }
  return withSource((source) => answerQuestion(source.id, question));
}
