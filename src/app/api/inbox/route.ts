import { db } from "@/lib/db";
import { withSource } from "@/lib/api";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const category = url.searchParams.get("category");
  const priority = url.searchParams.get("priority");
  const needsReply = url.searchParams.get("needsReply");
  const entityId = url.searchParams.get("entityId");
  const groupId = url.searchParams.get("groupId");
  const q = url.searchParams.get("q");
  const before = url.searchParams.get("before");
  const after = url.searchParams.get("after");
  const limit = Math.min(Number(url.searchParams.get("limit") ?? "50"), 200);
  const offset = Number(url.searchParams.get("offset") ?? "0");

  return withSource((source) => {
    const joins: string[] = ["LEFT JOIN document_analysis a ON a.document_id = d.id"];
    const where: string[] = ["d.source_id = ?"];
    const params: (string | number)[] = [source.id];

    if (category) {
      where.push("a.category = ?");
      params.push(category);
    }
    if (priority) {
      where.push("a.priority = ?");
      params.push(priority);
    }
    if (needsReply === "1") where.push("a.needs_reply = 1");
    if (entityId) {
      joins.push("JOIN participants p ON p.document_id = d.id");
      where.push("p.entity_id = ?");
      params.push(entityId);
    }
    if (groupId) {
      joins.push("JOIN group_members gm ON gm.document_id = d.id");
      where.push("gm.group_id = ?");
      params.push(groupId);
    }
    if (q) {
      joins.push("JOIN documents_fts f ON f.document_id = d.id");
      where.push("documents_fts MATCH ?");
      params.push(
        q
          .split(/\s+/)
          .map((t) => t.replace(/["*]/g, ""))
          .filter(Boolean)
          .map((t) => `"${t}"`)
          .join(" OR "),
      );
    }
    if (before) {
      where.push("d.ts < ?");
      params.push(Number(before));
    }
    if (after) {
      where.push("d.ts > ?");
      params.push(Number(after));
    }

    const sql = `
      SELECT DISTINCT d.id, d.title, d.snippet, d.from_name, d.from_email, d.ts, d.is_unread,
             a.category, a.priority, a.needs_reply, a.summary
      FROM documents d
      ${joins.join(" ")}
      WHERE ${where.join(" AND ")}
      ORDER BY d.ts DESC
      LIMIT ? OFFSET ?
    `;
    const rows = db()
      .prepare(sql)
      .all(...params, limit, offset);

    const countSql = `SELECT COUNT(DISTINCT d.id) AS n FROM documents d ${joins.join(" ")} WHERE ${where.join(" AND ")}`;
    const total = (db().prepare(countSql).get(...params) as { n: number }).n;

    return { documents: rows, total, limit, offset };
  });
}
