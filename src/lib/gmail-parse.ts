import type { GmailMessage, GmailMessagePart } from "./google";

/** Turns a raw Gmail API message into the flat shape we store. */

export type Address = { name: string; email: string };

export type ParsedEmail = {
  id: string;
  threadId: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  subject: string;
  snippet: string;
  bodyText: string;
  labels: string[];
  isUnread: boolean;
  internalDate: number;
  sizeEstimate: number;
};

function header(part: GmailMessagePart | undefined, name: string): string {
  const hit = part?.headers?.find(
    (h) => h.name.toLowerCase() === name.toLowerCase(),
  );
  return hit?.value ?? "";
}

/** `"Jane Doe" <jane@x.com>, bob@y.com` -> structured addresses. */
export function parseAddresses(raw: string): Address[] {
  if (!raw) return [];
  const out: Address[] = [];
  // Split on commas that are not inside quotes.
  const parts = raw.match(/(?:"[^"]*"|[^,])+/g) ?? [];
  for (const chunk of parts) {
    const piece = chunk.trim();
    if (!piece) continue;
    const angled = piece.match(/^(.*?)<([^>]+)>$/);
    if (angled) {
      const name = angled[1].trim().replace(/^"|"$/g, "").trim();
      const email = angled[2].trim().toLowerCase();
      if (email.includes("@")) out.push({ name: name || email, email });
      continue;
    }
    const bare = piece.replace(/^"|"$/g, "").trim().toLowerCase();
    if (bare.includes("@")) out.push({ name: bare, email: bare });
  }
  return out;
}

function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
    "utf8",
  );
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/** Depth-first walk that prefers text/plain and falls back to text/html. */
function extractBody(part: GmailMessagePart | undefined): string {
  if (!part) return "";
  const plain: string[] = [];
  const html: string[] = [];

  const walk = (node: GmailMessagePart) => {
    if (node.filename) return; // skip attachments
    const mime = node.mimeType ?? "";
    const data = node.body?.data;
    if (data) {
      if (mime.startsWith("text/plain")) plain.push(decodeBase64Url(data));
      else if (mime.startsWith("text/html")) html.push(decodeBase64Url(data));
    }
    for (const child of node.parts ?? []) walk(child);
  };
  walk(part);

  const raw = plain.length ? plain.join("\n") : stripHtml(html.join("\n"));
  return cleanBody(raw);
}

/** Collapses whitespace and drops quoted reply chains / common footers. */
export function cleanBody(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^>+/.test(t)) continue; // quoted reply
    if (/^On .+ wrote:$/i.test(t)) break; // start of quoted chain
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(t)) break;
    if (/^_{5,}$/.test(t)) break;
    kept.push(t);
  }
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function parseMessage(msg: GmailMessage): ParsedEmail {
  const payload = msg.payload;
  const from = parseAddresses(header(payload, "From"))[0] ?? null;
  const labels = msg.labelIds ?? [];
  return {
    id: msg.id,
    threadId: msg.threadId,
    from,
    to: parseAddresses(header(payload, "To")),
    cc: parseAddresses(header(payload, "Cc")),
    subject: header(payload, "Subject") || "(no subject)",
    snippet: (msg.snippet ?? "").trim(),
    bodyText: extractBody(payload),
    labels,
    isUnread: labels.includes("UNREAD"),
    internalDate: Number(msg.internalDate ?? 0),
    sizeEstimate: msg.sizeEstimate ?? 0,
  };
}
