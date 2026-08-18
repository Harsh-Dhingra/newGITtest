import { db } from "@/lib/db";
import { withSource } from "@/lib/api";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return withSource((source) => {
    const group = db()
      .prepare(`SELECT * FROM groups WHERE id = ? AND source_id = ?`)
      .get(id, source.id) as
      | { id: string; label: string; summary: string | null; keywords_json: string; size: number }
      | undefined;
    if (!group) {
      const err = new Error("Group not found") as Error & { status?: number };
      err.status = 404;
      throw err;
    }

    const members = db()
      .prepare(
        `SELECT d.id, d.title, d.snippet, d.from_name, d.from_email, d.ts, gm.score,
                a.category, a.priority
         FROM group_members gm
         JOIN documents d ON d.id = gm.document_id
         LEFT JOIN document_analysis a ON a.document_id = d.id
         WHERE gm.group_id = ? ORDER BY gm.score DESC, d.ts DESC`,
      )
      .all(id);

    return {
      id: group.id,
      label: group.label,
      summary: group.summary,
      keywords: JSON.parse(group.keywords_json) as string[],
      size: group.size,
      members,
    };
  });
}
