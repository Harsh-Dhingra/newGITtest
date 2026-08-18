import { config } from "./env";
import { db } from "./db";

/**
 * Minimal client for a local Ollama server — the only AI in this app.
 * No cloud calls, no API key: everything here talks to
 * `OLLAMA_BASE_URL` (default http://127.0.0.1:11434).
 */

const CHAT_MODEL_KEY = "ollama_chat_model";
const EMBED_MODEL_KEY = "ollama_embed_model";

function getSetting(key: string): string | null {
  const row = db().prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

function setSetting(key: string, value: string): void {
  db()
    .prepare(
      `INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    )
    .run(key, value);
}

/** The model actually in use — a DB-stored override if one was picked in Settings, else `.env`'s default. */
export function preferredChatModel(): string {
  return getSetting(CHAT_MODEL_KEY) ?? config.ollama.model;
}

export function preferredEmbedModel(): string {
  return getSetting(EMBED_MODEL_KEY) ?? config.ollama.embedModel;
}

export function setPreferredModel(kind: "chat" | "embed", model: string): void {
  setSetting(kind === "chat" ? CHAT_MODEL_KEY : EMBED_MODEL_KEY, model);
}

export class OllamaUnreachableError extends Error {
  constructor(cause: unknown) {
    super(
      `Can't reach Ollama at ${config.ollama.baseUrl}. Is it running? Try: ollama serve`,
    );
    this.name = "OllamaUnreachableError";
    this.cause = cause;
  }
}

async function call(path: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${config.ollama.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new OllamaUnreachableError(err);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Ollama ${path} failed (${res.status}): ${text.slice(0, 500)}`);
  }
  return res;
}

export type OllamaModel = {
  name: string;
  size: number;
  details?: { parameter_size?: string; quantization_level?: string; family?: string };
};

export async function listModels(): Promise<OllamaModel[]> {
  let res: Response;
  try {
    res = await fetch(`${config.ollama.baseUrl}/api/tags`);
  } catch (err) {
    throw new OllamaUnreachableError(err);
  }
  if (!res.ok) throw new Error(`Ollama /api/tags failed (${res.status})`);
  const data = (await res.json()) as { models?: OllamaModel[] };
  return data.models ?? [];
}

export type HealthReport = {
  reachable: boolean;
  chatModelPresent: boolean;
  embedModelPresent: boolean;
  models: string[];
  error?: string;
};

export async function health(): Promise<HealthReport> {
  try {
    const models = await listModels();
    const names = models.map((m) => m.name);
    const has = (want: string) =>
      names.some((n) => n === want || n.startsWith(`${want.split(":")[0]}:`));
    return {
      reachable: true,
      chatModelPresent: has(preferredChatModel()),
      embedModelPresent: has(preferredEmbedModel()),
      models: names,
    };
  } catch (err) {
    return {
      reachable: false,
      chatModelPresent: false,
      embedModelPresent: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export type JsonSchema = Record<string, unknown>;

/**
 * Chat completion constrained to a JSON Schema. Ollama guarantees the
 * response text parses against `schema` (see /api/chat `format`), so the
 * caller can trust `JSON.parse` here.
 */
export async function chatJson<T>(opts: {
  system?: string;
  prompt: string;
  schema: JsonSchema;
  model?: string;
  temperature?: number;
}): Promise<T> {
  const messages = [
    ...(opts.system ? [{ role: "system", content: opts.system }] : []),
    { role: "user", content: opts.prompt },
  ];
  const res = await call("/api/chat", {
    model: opts.model ?? preferredChatModel(),
    messages,
    stream: false,
    format: opts.schema,
    options: { temperature: opts.temperature ?? 0 },
    keep_alive: "10m",
  });
  const data = (await res.json()) as { message?: { content?: string } };
  const content = data.message?.content ?? "";
  try {
    return JSON.parse(content) as T;
  } catch (err) {
    throw new Error(
      `Ollama returned non-JSON despite a schema (model may not support structured outputs): ${content.slice(0, 300)}`,
    );
  }
}

/** Batched embeddings. Order of the result matches the order of `texts`. */
export async function embed(texts: string[], model?: string): Promise<number[][]> {
  if (texts.length === 0) return [];
  const res = await call("/api/embed", {
    model: model ?? preferredEmbedModel(),
    input: texts,
    keep_alive: "10m",
  });
  const data = (await res.json()) as { embeddings?: number[][] };
  if (!data.embeddings || data.embeddings.length !== texts.length) {
    throw new Error("Ollama /api/embed returned an unexpected shape");
  }
  return data.embeddings;
}
