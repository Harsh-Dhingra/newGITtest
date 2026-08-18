# MailMind

A local-first, AI-powered dashboard for Gmail: it syncs your mail, builds a
**knowledge graph** of the people, organizations and topics you email about,
and groups related emails together — all analyzed by a **local Ollama
model**, not a cloud API. Your mail and your AI usage never leave your
machine.

- **Overview** — sync/analyze pipeline status, stats, needs-reply queue.
- **Graph** — an interactive, force-directed knowledge graph of everyone and
  everything mentioned in your inbox, with time-travel ("as of" a date).
- **Groups** — emails clustered by what they're actually about (plus
  thread/sender-domain/category views).
- **Inbox** — filterable, searchable email list with AI category/priority/
  summary/action-items.
- **Ask** — chat over your mailbox (hybrid full-text + semantic + graph
  retrieval), answers cite the emails they came from.

See `.claude/skills/knowledge-graph/SKILL.md` for how the graph engine
(entity resolution, bi-temporal edges) actually works under the hood.

## Requirements

- Node.js 20+
- [Ollama](https://ollama.com), running locally
- A Google Cloud project with the Gmail API enabled (free, a few minutes to set up)

## 1. Install dependencies

```bash
npm install
```

## 2. Set up Ollama (local AI — free)

```bash
ollama pull llama3.1:8b       # analysis, entity extraction, chat
ollama pull nomic-embed-text  # embeddings, for clustering & search
ollama serve                  # if it isn't already running
```

Any Ollama chat model that supports structured outputs works — change it
later from the Settings page, or via `OLLAMA_MODEL` below. Bigger models
(14B/32B) give noticeably better extraction quality if your machine can run
them.

## 3. Set up Gmail OAuth (free, Google Cloud)

1. Go to the [Google Cloud Console](https://console.cloud.google.com/apis/credentials).
2. Create a project (or pick an existing one), then **enable the Gmail API**
   under "APIs & Services → Library".
3. Under "APIs & Services → OAuth consent screen": choose **External**, fill
   in the required fields, and add yourself under **Test users** — this app
   isn't Google-verified, so only test users can sign in, and Google will
   show an "unverified app" warning that you click through.
4. Under "APIs & Services → Credentials", create an **OAuth client ID** of
   type **Web application**, and add this exact redirect URI:
   ```
   http://localhost:3000/api/auth/google/callback
   ```
5. Copy the generated **Client ID** and **Client secret**.

## 4. Configure the app

```bash
cp .env.example .env.local
```

Fill in `.env.local`:

```bash
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
SESSION_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
```

(`SESSION_SECRET` signs your session cookie; `ENCRYPTION_KEY` encrypts your
Gmail tokens at rest in the local SQLite file. Generate both with
`openssl rand -hex 32`.)

## 5. Run it

```bash
npm run dev
```

Open http://localhost:3000, click **Connect Gmail**, then from the Overview
page's pipeline card run, in order: **Sync → Analyze → Embed → Build graph →
Group**. Each step reports live progress and is safe to re-run — it only
processes what's new.

First sync of a few hundred emails is quick; the **Analyze** step is the slow
one (an 8B local model does roughly 2–5 seconds per email), so a first-time
sync of 1,000 emails can take 30–60 minutes. It's resumable — closing the tab
or restarting the app doesn't lose progress, and only ever re-processes what
hasn't been analyzed yet.

## Try it without Gmail

Want to see the full pipeline — real Ollama extraction, the knowledge graph,
clustering, Ask — without waiting on Google OAuth or a real inbox? Seed a
demo account instead:

```bash
npm run seed:demo
npm run dev
```

The script prints a `document.cookie = "..."` line — paste it into your
browser's console at http://localhost:3000 and reload; you're now "signed
in" as a demo account with 16 realistic, unanalyzed emails across several
threads (a work project, an invoice, a travel booking, a support thread,
newsletters, a security alert). From Overview, run **Analyze → Embed →
Build graph → Group** in order — each one calls your real local Ollama, same
as it would for real mail (skip **Sync**: the demo account has no real
Gmail token, so that one will fail — that's expected). Re-running
`npm run seed:demo` is safe; it reuses the same demo account instead of
duplicating it, and just hands you a fresh login cookie.

## How it works

```
Gmail (OAuth, read-only) → connector → documents/participants (SQLite)
   → deterministic pre-pass (skips newsletters) → Ollama extraction
   → Ollama embeddings → entity resolution → knowledge graph (bi-temporal edges)
   → clustering (leader clustering + Ollama labeling)
   → hybrid retrieval (full-text + vector + graph) → Ollama chat, for Ask
```

Everything lives in one SQLite file (`./data/mailmind.db` by default,
configurable via `DATABASE_PATH`). The only network calls this app makes are
to Google (to fetch your mail) and to `OLLAMA_BASE_URL` (default
`http://127.0.0.1:11434`) — no other service ever sees your data.

The connector layer (`src/lib/connectors/`) is pluggable: Gmail is the first
implementation, but `documents`/`participants`/the whole graph and clustering
pipeline are source-agnostic, so a Calendar or Slack connector could plug in
without touching anything downstream.

## Verifying it works

```bash
npm run typecheck   # TypeScript, strict
npm run build       # production build
npm run selftest    # synthetic-data test of the graph/resolution/clustering/
                     # retrieval logic — skips (doesn't fail) any check that
                     # needs Ollama if it isn't reachable
```

## Project layout

```
src/lib/connectors/   Connector interface + Gmail implementation
src/lib/db.ts         SQLite schema (documents, entities, edges, groups, jobs, ...)
src/lib/ollama.ts     Local LLM client (structured chat, batch embeddings)
src/lib/ai/           Deterministic pre-pass + LLM extraction + JSON schemas
src/lib/graph/        Entity resolution, graph building, graph traversal
src/lib/cluster.ts    Deterministic + semantic (embedding) clustering
src/lib/retrieval.ts  Hybrid retrieval (FTS + vector + graph) + RAG answers
src/lib/jobs.ts       Resumable background job runner (sync/enrich/embed/graph/cluster)
src/app/api/          REST routes wiring the lib layer to the UI
src/app/              Overview, Graph, Groups, Inbox, Ask, Settings pages
src/components/       GraphCanvas (custom force-directed renderer), shared UI
scripts/selftest.ts   Non-Gmail, non-UI test harness
scripts/seed-demo.ts  Seeds a demo account so you can try the app without Gmail
.claude/skills/       Notes on the graph engine's design (see SKILL.md there)
```
