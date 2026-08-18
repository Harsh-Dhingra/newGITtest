import { db, now } from "./../db";
import { config } from "./../env";
import { chatJson } from "./../ollama";
import { mapWithConcurrency } from "./../concurrency";
import type { JobContext } from "./../jobs";
import type { DocumentRow } from "./../documents";
import { EXTRACTION_SCHEMA, type ExtractionResult } from "./schemas";

const NEWSLETTER_LABELS = new Set(["CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_SOCIAL"]);
const NEWSLETTER_FROM = /(no-?reply|newsletter|notifications?|updates?|mailer|digest)@/i;
const UNSUBSCRIBE_RE = /\bunsubscribe\b/i;
const MAX_BODY_CHARS = 6000;

/** Free, instant classification that lets us skip the LLM for obvious bulk mail. */
export function isLikelyNewsletter(doc: DocumentRow): boolean {
  const labels: string[] = safeParseArray(doc.labels_json);
  if (labels.some((l) => NEWSLETTER_LABELS.has(l))) return true;
  if (doc.from_email && NEWSLETTER_FROM.test(doc.from_email)) return true;
  if (doc.body && UNSUBSCRIBE_RE.test(doc.body.slice(-800))) return true;
  return false;
}

function safeParseArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function cheapNewsletterAnalysis(doc: DocumentRow): ExtractionResult {
  return {
    category: "newsletter",
    priority: "low",
    sentiment: "neutral",
    summary: doc.snippet?.trim() || doc.title?.trim() || "(no summary)",
    action_items: [],
    due_date: null,
    needs_reply: false,
    entities: [],
    relations: [],
  };
}

function buildPrompt(doc: DocumentRow): string {
  const body = (doc.body ?? "").slice(0, MAX_BODY_CHARS);
  return [
    `From: ${doc.from_name ?? ""} <${doc.from_email ?? ""}>`,
    `Subject: ${doc.title ?? ""}`,
    `Date: ${new Date(doc.ts).toISOString()}`,
    "",
    body || doc.snippet || "(empty body)",
  ].join("\n");
}

const SYSTEM_PROMPT = `You analyze one email at a time for a personal inbox dashboard. Be terse and factual — never invent facts not present in the email. Extract only entities/relations explicitly mentioned or clearly implied (the sender and recipients count as person entities). Prefer few, high-confidence entities over many speculative ones.`;

async function analyzeWithLlm(doc: DocumentRow): Promise<ExtractionResult> {
  return chatJson<ExtractionResult>({
    system: SYSTEM_PROMPT,
    prompt: buildPrompt(doc),
    schema: EXTRACTION_SCHEMA,
  });
}

function persistAnalysis(doc: DocumentRow, sourceId: string, result: ExtractionResult, model: string) {
  const conn = db();
  conn
    .prepare(
      `INSERT INTO document_analysis (
        document_id, source_id, category, priority, sentiment, summary,
        action_items_json, due_date, needs_reply, is_newsletter, model, created_at
      ) VALUES (@document_id, @source_id, @category, @priority, @sentiment, @summary,
        @action_items_json, @due_date, @needs_reply, @is_newsletter, @model, @created_at)
      ON CONFLICT(document_id) DO UPDATE SET
        category = excluded.category, priority = excluded.priority, sentiment = excluded.sentiment,
        summary = excluded.summary, action_items_json = excluded.action_items_json,
        due_date = excluded.due_date, needs_reply = excluded.needs_reply,
        is_newsletter = excluded.is_newsletter, model = excluded.model`,
    )
    .run({
      document_id: doc.id,
      source_id: sourceId,
      category: result.category,
      priority: result.priority,
      sentiment: result.sentiment,
      summary: result.summary,
      action_items_json: JSON.stringify(result.action_items),
      due_date: result.due_date,
      needs_reply: result.needs_reply ? 1 : 0,
      is_newsletter: result.category === "newsletter" ? 1 : 0,
      model,
      created_at: now(),
    });

  conn
    .prepare(
      `INSERT INTO document_extractions (document_id, source_id, entities_json, relations_json, graphed, created_at)
       VALUES (?, ?, ?, ?, 0, ?)
       ON CONFLICT(document_id) DO UPDATE SET
         entities_json = excluded.entities_json, relations_json = excluded.relations_json,
         graphed = 0, created_at = excluded.created_at`,
    )
    .run(doc.id, sourceId, JSON.stringify(result.entities), JSON.stringify(result.relations), now());
}

function pendingDocuments(sourceId: string): DocumentRow[] {
  return db()
    .prepare(
      `SELECT d.* FROM documents d
       LEFT JOIN document_analysis a ON a.document_id = d.id
       WHERE d.source_id = ? AND a.document_id IS NULL
       ORDER BY d.ts DESC`,
    )
    .all(sourceId) as DocumentRow[];
}

/** Job runner entry point: analyzes every document that has no analysis yet. */
export async function enrichPendingDocuments(ctx: JobContext): Promise<void> {
  const docs = pendingDocuments(ctx.sourceId);
  ctx.setProgress(0, docs.length, docs.length ? "Analyzing emails…" : "Nothing to analyze");
  if (docs.length === 0) return;

  let done = 0;
  const model = config.ollama.model;

  await mapWithConcurrency(docs, config.aiConcurrency, async (doc) => {
    if (ctx.signal.aborted) return;
    try {
      const result = isLikelyNewsletter(doc) ? cheapNewsletterAnalysis(doc) : await analyzeWithLlm(doc);
      persistAnalysis(doc, ctx.sourceId, result, isLikelyNewsletter(doc) ? "heuristic" : model);
    } catch (err) {
      // One bad email shouldn't sink the whole batch — record a minimal
      // fallback analysis so it doesn't get retried forever, and move on.
      persistAnalysis(
        doc,
        ctx.sourceId,
        {
          category: "other",
          priority: "normal",
          sentiment: "neutral",
          summary: doc.snippet?.trim() || "(analysis failed)",
          action_items: [],
          due_date: null,
          needs_reply: false,
          entities: [],
          relations: [],
        },
        "error:" + (err instanceof Error ? err.message.slice(0, 80) : "unknown"),
      );
    }
    done += 1;
    ctx.setProgress(done, docs.length, `Analyzing emails… (${done}/${docs.length})`);
  });

  db()
    .prepare(`UPDATE sync_state SET last_enriched_at = ? WHERE source_id = ?`)
    .run(now(), ctx.sourceId);
}
