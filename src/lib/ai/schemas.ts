import type { JsonSchema } from "../ollama";

/** Shared enums so the extraction prompt, the schema, and the UI chips agree. */
export const CATEGORIES = [
  "work",
  "personal",
  "finance",
  "travel",
  "shopping",
  "newsletter",
  "social",
  "support",
  "security",
  "other",
] as const;
export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export const SENTIMENTS = ["positive", "neutral", "negative"] as const;
export const ENTITY_TYPES = [
  "person",
  "organization",
  "topic",
  "project",
  "event",
  "location",
] as const;
export const RELATION_TYPES = [
  "works_at",
  "discusses",
  "part_of",
  "attends",
  "related_to",
] as const;

export type Category = (typeof CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Sentiment = (typeof SENTIMENTS)[number];
export type EntityType = (typeof ENTITY_TYPES)[number];
export type RelationType = (typeof RELATION_TYPES)[number];

export type ExtractedEntity = { name: string; type: EntityType; role: string };
export type ExtractedRelation = { from: string; to: string; type: RelationType };

export type ExtractionResult = {
  category: Category;
  priority: Priority;
  sentiment: Sentiment;
  summary: string;
  action_items: string[];
  due_date: string | null;
  needs_reply: boolean;
  entities: ExtractedEntity[];
  relations: ExtractedRelation[];
};

export const EXTRACTION_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    category: { type: "string", enum: [...CATEGORIES] },
    priority: { type: "string", enum: [...PRIORITIES] },
    sentiment: { type: "string", enum: [...SENTIMENTS] },
    summary: { type: "string", description: "One or two sentence summary of the email." },
    action_items: { type: "array", items: { type: "string" } },
    due_date: {
      type: ["string", "null"],
      description: "ISO 8601 date (YYYY-MM-DD) if the email implies a deadline, else null.",
    },
    needs_reply: { type: "boolean" },
    entities: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          type: { type: "string", enum: [...ENTITY_TYPES] },
          role: {
            type: "string",
            description: "Short role/context, e.g. 'sender', 'mentioned employer', 'project name'.",
          },
        },
        required: ["name", "type", "role"],
      },
    },
    relations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          from: { type: "string", description: "Entity name (must appear in entities[])" },
          to: { type: "string", description: "Entity name (must appear in entities[])" },
          type: { type: "string", enum: [...RELATION_TYPES] },
        },
        required: ["from", "to", "type"],
      },
    },
  },
  required: [
    "category",
    "priority",
    "sentiment",
    "summary",
    "action_items",
    "due_date",
    "needs_reply",
    "entities",
    "relations",
  ],
};

export type ClusterLabel = { label: string; summary: string; keywords: string[] };

export const CLUSTER_LABEL_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    label: { type: "string", description: "Short (2-5 word) name for this group of emails." },
    summary: { type: "string", description: "One sentence describing what ties these emails together." },
    keywords: { type: "array", items: { type: "string" }, maxItems: 6 },
  },
  required: ["label", "summary", "keywords"],
};

export type AdjudicateResult = { same: boolean; confidence: number; reason: string };

export const ADJUDICATE_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    same: { type: "boolean", description: "True if both names refer to the same real-world entity." },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    reason: { type: "string" },
  },
  required: ["same", "confidence", "reason"],
};

export type AnswerResult = { answer: string; citations: string[] };

export const ANSWER_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    answer: { type: "string", description: "The answer, written in plain prose." },
    citations: {
      type: "array",
      items: { type: "string" },
      description: "document_id values (from the provided context) that support the answer.",
    },
  },
  required: ["answer", "citations"],
};
