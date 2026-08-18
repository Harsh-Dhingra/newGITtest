/**
 * Seeds a demo Gmail account with realistic, *unanalyzed* mail into the
 * app's real database (whatever `DATABASE_PATH` in .env.local points at) —
 * unlike scripts/selftest.ts, this data is meant to stick around so you can
 * click through the actual UI with your own local Ollama, no real Gmail
 * account required.
 *
 * Nothing here is pre-analyzed: no document_analysis, document_extractions,
 * or document_embeddings rows are created. Running the Overview page's
 * pipeline buttons (Analyze → Embed → Build graph → Group) against this
 * data calls your real Ollama server, same as it would for real mail.
 *
 * Run with: npm run seed:demo
 */
import fs from "node:fs";
import path from "node:path";

/**
 * Next.js auto-loads .env.local for `next dev`/`next build`, but a plain
 * `tsx` script gets no such help — load it ourselves before anything below
 * reads `process.env` (lib/env.ts's getters are lazy, so this just needs to
 * run before `main()`, not before the imports).
 */
function loadEnvLocal() {
  const file = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (!match) continue;
    const key = match[1];
    let value = (match[2] ?? "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvLocal();

import { db, newId, now } from "../src/lib/db";
import { encrypt, hmac, randomId } from "../src/lib/crypto";
import { config } from "../src/lib/env";
import { upsertDocuments } from "../src/lib/documents";
import type { NormalizedDocument } from "../src/lib/connectors/types";

const DEMO_EMAIL = "demo@mailmind.local";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const daysAgo = (n: number, hour = 9) => {
  const d = new Date(NOW - n * DAY);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
};

function doc(partial: Omit<NormalizedDocument, "kind" | "labels" | "isUnread" | "sizeEstimate"> & {
  labels?: string[];
  isUnread?: boolean;
}): NormalizedDocument {
  return {
    kind: "email",
    labels: [],
    isUnread: false,
    sizeEstimate: partial.body.length,
    ...partial,
  };
}

const ME = { name: "Alex Rivera", email: "alex@northwindanalytics.example" };
const MARIA = { name: "Maria Chen", email: "maria.chen@northwindanalytics.example" };
const DAVID = { name: "David Okafor", email: "david.okafor@northwindanalytics.example" };
const PRIYA = { name: "Priya Sharma", email: "priya.sharma@gmail.example" };
const BRIGHTLINE = { name: "Brightline Consulting Billing", email: "accounts@brightlineconsulting.example" };
const SKYWAY = { name: "SkyWay Airlines", email: "reservations@skyway-air.example" };
const HARBORVIEW = { name: "Harborview Suites", email: "bookings@harborviewsuites.example" };
const SUPPORT = { name: "Northwind Support", email: "support@northwindanalytics.example" };
const CUSTOMER = { name: "Jordan Blake", email: "jordan.blake@acmeretail.example" };
const SECURITY = { name: "Account Security", email: "security-noreply@accountsvc.example" };
const DEALS = { name: "GearUp Deals", email: "deals@gearupstore.example" };
const DIGEST = { name: "DevWeekly Digest", email: "digest@devweekly.example" };
const SOCIAL = { name: "ConnectHub", email: "notify@connecthub.example" };

const DOCS: NormalizedDocument[] = [
  // --- Work project thread: Q3 platform migration -------------------------
  doc({
    externalId: "demo-1",
    threadKey: "demo-thread-migration",
    title: "Q3 platform migration — kickoff",
    from: MARIA,
    to: [ME, DAVID],
    cc: [],
    snippet: "Kicking off the Q3 platform migration off the legacy warehouse.",
    body: `Hi Alex, David,

Let's kick off the Q3 platform migration. Goal is to move Northwind Analytics off the legacy warehouse and onto Snowflake by end of September. David, can you own the schema migration plan? I'll handle stakeholder updates.

First checkpoint: draft plan by next Friday.

Thanks,
Maria`,
    ts: daysAgo(28),
  }),
  doc({
    externalId: "demo-2",
    threadKey: "demo-thread-migration",
    title: "Re: Q3 platform migration — kickoff",
    from: DAVID,
    to: [MARIA, ME],
    cc: [],
    snippet: "Draft schema migration plan attached, using Snowflake's bulk loader.",
    body: `Maria, Alex,

Draft plan below. We'll use Snowflake's bulk loader for the historical tables and dual-write for anything still on the old warehouse during the cutover window.

Risks: the reporting dashboards query the legacy schema directly in a few places — I'll need Alex's help finding all of them.

- David`,
    ts: daysAgo(25),
  }),
  doc({
    externalId: "demo-3",
    threadKey: "demo-thread-migration",
    title: "Re: Q3 platform migration — kickoff",
    from: ME,
    to: [DAVID, MARIA],
    cc: [],
    snippet: "Found 6 dashboards on the legacy schema, list attached.",
    body: `Found 6 dashboards still querying the legacy schema directly. I'll start updating them to point at Snowflake once your migration lands in staging, David.

Maria — can we get 30 min this week to walk the stakeholders through the cutover date?`,
    ts: daysAgo(21),
  }),
  doc({
    externalId: "demo-4",
    threadKey: "demo-thread-migration",
    title: "Re: Q3 platform migration — cutover scheduled",
    from: MARIA,
    to: [ME, DAVID],
    cc: [],
    snippet: "Cutover scheduled for Sept 15. Please review the runbook by Friday.",
    body: `Team,

Cutover is scheduled for September 15, 9pm. Runbook is in the shared doc — please review by Friday and flag anything missing. David, can you confirm the rollback plan works against last week's snapshot?

Maria`,
    ts: daysAgo(9),
  }),

  // --- Finance / invoice thread -------------------------------------------
  doc({
    externalId: "demo-5",
    threadKey: "demo-thread-invoice-brightline",
    title: "Invoice #4471 due August 30",
    from: BRIGHTLINE,
    to: [ME],
    cc: [],
    snippet: "Invoice #4471 for consulting services, due August 30.",
    body: `Hi Alex,

Attached is invoice #4471 for consulting services rendered in July ($4,200). Payment is due by August 30. Let us know if you have any questions about the line items.

Brightline Consulting Billing`,
    ts: daysAgo(14),
    labels: [],
  }),
  doc({
    externalId: "demo-6",
    threadKey: "demo-thread-invoice-brightline",
    title: "Re: Invoice #4471 due August 30",
    from: ME,
    to: [BRIGHTLINE],
    cc: [],
    snippet: "Confirming payment was submitted today.",
    body: `Confirming payment for invoice #4471 was submitted today via bank transfer. Please let me know once it's received on your end.

Thanks,
Alex`,
    ts: daysAgo(12),
  }),

  // --- Travel booking -------------------------------------------------------
  doc({
    externalId: "demo-7",
    threadKey: "demo-thread-travel",
    title: "Your SkyWay Airlines booking confirmation — SEA to AUS",
    from: SKYWAY,
    to: [ME],
    cc: [],
    snippet: "Flight confirmed, SEA to AUS, October 3rd.",
    body: `Your flight is confirmed.

Confirmation code: 8KJQ2P
October 3 — Seattle (SEA) to Austin (AUS), departs 7:45am
Return: October 6, departs 6:10pm

Thanks for flying SkyWay Airlines.`,
    ts: daysAgo(6),
  }),
  doc({
    externalId: "demo-8",
    threadKey: "demo-thread-travel",
    title: "Harborview Suites — reservation confirmed",
    from: HARBORVIEW,
    to: [ME],
    cc: [],
    snippet: "Reservation confirmed for October 3-6 in Austin.",
    body: `Dear Alex Rivera,

Your reservation at Harborview Suites Austin is confirmed for October 3-6 (3 nights), King room. Check-in is 3pm.

We look forward to hosting you.`,
    ts: daysAgo(6),
  }),

  // --- Personal ---------------------------------------------------------
  doc({
    externalId: "demo-9",
    threadKey: "demo-thread-personal-priya",
    title: "Weekend hike?",
    from: PRIYA,
    to: [ME],
    cc: [],
    snippet: "Want to do the Rattlesnake Ridge trail this Saturday?",
    body: `Hey Alex! A few of us are doing the Rattlesnake Ridge trail Saturday morning, want to join? Thinking 8am start to beat the crowds.

Priya`,
    ts: daysAgo(4),
    isUnread: true,
  }),
  doc({
    externalId: "demo-10",
    threadKey: "demo-thread-personal-priya",
    title: "Re: Weekend hike?",
    from: ME,
    to: [PRIYA],
    cc: [],
    snippet: "I'm in, see you at the trailhead.",
    body: `I'm in! I'll bring the trail mix. See you at the trailhead at 8.`,
    ts: daysAgo(3),
  }),

  // --- Support thread -------------------------------------------------------
  doc({
    externalId: "demo-11",
    threadKey: "demo-thread-support-acme",
    title: "Dashboard export failing for Acme Retail account",
    from: CUSTOMER,
    to: [SUPPORT],
    cc: [ME],
    snippet: "CSV export has been failing since yesterday with a timeout.",
    body: `Hi team,

The CSV export on our analytics dashboard has been failing since yesterday afternoon — it just times out after a minute. This is blocking our weekly reporting for Acme Retail. Can someone take a look?

Jordan Blake
Acme Retail`,
    ts: daysAgo(2),
    isUnread: true,
  }),
  doc({
    externalId: "demo-12",
    threadKey: "demo-thread-support-acme",
    title: "Re: Dashboard export failing for Acme Retail account",
    from: ME,
    to: [CUSTOMER],
    cc: [SUPPORT],
    snippet: "Looking into it now, will update within the hour.",
    body: `Hi Jordan,

Sorry about that — looking into it now. Likely related to the migration work we've had in flight. Will update you within the hour.

Alex`,
    ts: daysAgo(2, 11),
    isUnread: true,
  }),

  // --- Security alert -------------------------------------------------------
  doc({
    externalId: "demo-13",
    threadKey: "demo-thread-security",
    title: "New sign-in to your account from an unrecognized device",
    from: SECURITY,
    to: [ME],
    cc: [],
    snippet: "We noticed a new sign-in from Chrome on Windows in Austin, TX.",
    body: `We noticed a new sign-in to your account.

Device: Chrome on Windows
Location: Austin, TX
Time: ${new Date(daysAgo(1)).toUTCString()}

If this was you, no action is needed. If you don't recognize this activity, please secure your account immediately.`,
    ts: daysAgo(1),
    isUnread: true,
  }),

  // --- Newsletters / promo (should be classified without an LLM call) -----
  doc({
    externalId: "demo-14",
    threadKey: "demo-thread-promo-gearup",
    title: "⚡ 48-hour flash sale: 40% off everything",
    from: DEALS,
    to: [ME],
    cc: [],
    snippet: "Huge savings storewide, this weekend only.",
    body: `Don't miss out — 40% off everything storewide, this weekend only! Shop now before it's gone.

You're receiving this because you subscribed to GearUp Deals. Unsubscribe at any time.`,
    ts: daysAgo(5),
    labels: ["CATEGORY_PROMOTIONS"],
  }),
  doc({
    externalId: "demo-15",
    threadKey: "demo-thread-digest-devweekly",
    title: "DevWeekly Digest — Issue #214",
    from: DIGEST,
    to: [ME],
    cc: [],
    snippet: "This week: Snowflake vs BigQuery, and 9 other links.",
    body: `This week in DevWeekly:

1. Snowflake vs BigQuery in 2026 — a practical comparison
2. Why your CI is slow (and how to fix it)
3. Nine more links you might have missed

To stop receiving DevWeekly, unsubscribe here.`,
    ts: daysAgo(10),
    labels: ["CATEGORY_UPDATES"],
  }),
  doc({
    externalId: "demo-16",
    threadKey: "demo-thread-social-connecthub",
    title: "3 people mentioned you this week",
    from: SOCIAL,
    to: [ME],
    cc: [],
    snippet: "See what you missed on ConnectHub this week.",
    body: `You have 3 new mentions and 12 new connections on ConnectHub. Log in to see what you missed.

Manage your notification settings or unsubscribe from these emails.`,
    ts: daysAgo(15),
    labels: ["CATEGORY_SOCIAL"],
  }),
];

function upsertDemoSource(): string {
  const conn = db();
  const existing = conn
    .prepare(`SELECT id FROM sources WHERE connector = 'gmail' AND account_email = ?`)
    .get(DEMO_EMAIL) as { id: string } | undefined;
  if (existing) return existing.id;

  const id = newId("src");
  conn
    .prepare(
      `INSERT INTO sources (id, connector, account_email, account_name, access_token_enc,
       token_expires_at, status, status_detail, created_at, updated_at)
       VALUES (?, 'gmail', ?, 'Demo Account', ?, 0, 'connected', 'Demo data — Sync will fail, this is not a real Gmail token', ?, ?)`,
    )
    .run(id, DEMO_EMAIL, encrypt("demo-not-a-real-token"), now(), now());
  conn.prepare(`INSERT OR IGNORE INTO sync_state (source_id) VALUES (?)`).run(id);
  return id;
}

function createDemoSession(sourceId: string): string {
  const id = randomId(32);
  const ttlMs = 30 * 24 * 60 * 60 * 1000;
  db()
    .prepare(`INSERT INTO sessions (id, source_id, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .run(id, sourceId, now(), now() + ttlMs);
  return `${id}.${hmac(id, config.sessionSecret)}`;
}

function main() {
  if (!config.sessionSecret || !/^[0-9a-fA-F]{64}$/.test(config.encryptionKey)) {
    console.error(
      "SESSION_SECRET / ENCRYPTION_KEY aren't set. Copy .env.example to .env.local and fill them in first\n" +
        "(openssl rand -hex 32 for each) — see README.md.",
    );
    process.exit(1);
  }

  const sourceId = upsertDemoSource();
  const inserted = upsertDocuments(sourceId, DOCS);
  const cookie = createDemoSession(sourceId);

  console.log(`\nSeeded ${inserted} demo emails across ${new Set(DOCS.map((d) => d.threadKey)).size} threads.\n`);
  console.log("1. Start the app:  npm run dev");
  console.log("2. Open http://localhost:3000, open the browser console (F12), and run:\n");
  console.log(`   document.cookie = "mailmind_session=${cookie}; path=/"\n`);
  console.log("3. Reload the page — you're now 'signed in' as the demo account.");
  console.log(
    "4. From Overview, run the pipeline buttons in order: Analyze → Embed → Build graph → Group.\n" +
      "   (Skip Sync — this demo account has no real Gmail token, so Sync will fail; that's expected.)",
  );
  console.log("5. Each step calls your real local Ollama. Then explore Graph, Groups, Inbox, and Ask.\n");
}

main();
