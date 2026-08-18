import { db } from "@/lib/db";
import { withSource } from "@/lib/api";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") ?? "semantic";

  return withSource((source) => {
    const groups = db()
      .prepare(
        `SELECT id, label, summary, keywords_json, size, created_at FROM groups
         WHERE source_id = ? AND kind = ? ORDER BY size DESC`,
      )
      .all(source.id, kind) as {
      id: string;
      label: string;
      summary: string | null;
      keywords_json: string;
      size: number;
      created_at: number;
    }[];

    return groups.map((g) => ({
      id: g.id,
      label: g.label,
      summary: g.summary,
      keywords: JSON.parse(g.keywords_json) as string[],
      size: g.size,
      createdAt: g.created_at,
    }));
  });
}
