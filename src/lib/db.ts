import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./env";

/**
 * One SQLite file holds everything: connected sources, normalized documents,
 * AI analysis, the knowledge graph and the clusters. Nothing leaves the
 * machine. The schema is connector-agnostic — Gmail is the first source,
 * but `documents`/`participants` hold whatever future connectors add too.
 */

let instance: Database.Database | null = null;

export function db(): Database.Database {
  if (instance) return instance;

  const file = path.resolve(process.cwd(), config.databasePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const conn = new Database(file);
  conn.pragma("journal_mode = WAL");
  conn.pragma("foreign_keys = ON");
  migrate(conn);
  instance = conn;
  return conn;
}

function migrate(conn: Database.Database) {
  conn.exec(`
    -- A connected account for one connector (today: Gmail).
    CREATE TABLE IF NOT EXISTS sources (
      id                TEXT PRIMARY KEY,
      connector         TEXT NOT NULL,           -- 'gmail' | future: 'gcal' | 'slack' | ...
      account_email     TEXT NOT NULL,
      account_name      TEXT,
      access_token_enc  TEXT NOT NULL,
      refresh_token_enc TEXT,
      token_expires_at  INTEGER NOT NULL DEFAULT 0,
      scope             TEXT,
      cursor            TEXT,                    -- connector-defined sync cursor (e.g. Gmail historyId)
      status            TEXT NOT NULL DEFAULT 'connected', -- connected | error | disconnected
      status_detail     TEXT,
      created_at        INTEGER NOT NULL,
      updated_at        INTEGER NOT NULL,
      UNIQUE(connector, account_email)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT PRIMARY KEY,
      source_id  TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state      TEXT PRIMARY KEY,
      connector  TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    -- One row per normalized item (an email today; a calendar event or
    -- Slack message tomorrow — same shape either way).
    CREATE TABLE IF NOT EXISTS documents (
      id            TEXT PRIMARY KEY,             -- source_id + ':' + external_id
      source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      external_id   TEXT NOT NULL,                -- connector's native id (Gmail message id)
      kind          TEXT NOT NULL DEFAULT 'email',
      thread_key    TEXT NOT NULL,
      title         TEXT,
      body          TEXT,
      snippet       TEXT,
      from_name     TEXT,
      from_email    TEXT,
      to_json       TEXT NOT NULL DEFAULT '[]',
      cc_json       TEXT NOT NULL DEFAULT '[]',
      labels_json   TEXT NOT NULL DEFAULT '[]',
      is_unread     INTEGER NOT NULL DEFAULT 0,
      ts            INTEGER NOT NULL,             -- epoch ms, when the item happened
      size_estimate INTEGER NOT NULL DEFAULT 0,
      created_at    INTEGER NOT NULL,
      UNIQUE(source_id, external_id)
    );
    CREATE INDEX IF NOT EXISTS idx_documents_source_ts ON documents(source_id, ts DESC);
    CREATE INDEX IF NOT EXISTS idx_documents_thread ON documents(thread_key);
    CREATE INDEX IF NOT EXISTS idx_documents_from ON documents(source_id, from_email);

    -- Resolved participants of a document (sender/recipient), pointing at a
    -- canonical entity once entity resolution has run. Populated at ingest
    -- time with entity_id = NULL, backfilled by the graph builder.
    CREATE TABLE IF NOT EXISTS participants (
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      name        TEXT NOT NULL DEFAULT '',
      email       TEXT NOT NULL DEFAULT '',
      role        TEXT NOT NULL,                  -- from | to | cc
      entity_id   TEXT REFERENCES entities(id) ON DELETE SET NULL,
      PRIMARY KEY (document_id, email, role)
    );
    CREATE INDEX IF NOT EXISTS idx_participants_entity ON participants(entity_id);
    CREATE INDEX IF NOT EXISTS idx_participants_email ON participants(email);

    -- Result of the local LLM pass over a single document.
    CREATE TABLE IF NOT EXISTS document_analysis (
      document_id       TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      source_id         TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      category          TEXT NOT NULL,
      priority          TEXT NOT NULL,
      sentiment         TEXT NOT NULL,
      summary           TEXT NOT NULL,
      action_items_json TEXT NOT NULL DEFAULT '[]',
      due_date          TEXT,
      needs_reply       INTEGER NOT NULL DEFAULT 0,
      is_newsletter     INTEGER NOT NULL DEFAULT 0,
      model             TEXT NOT NULL,
      created_at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_analysis_category ON document_analysis(source_id, category);
    CREATE INDEX IF NOT EXISTS idx_analysis_priority ON document_analysis(source_id, priority);

    -- Raw entities/relations the LLM extraction pass found in a document,
    -- before entity resolution. The graph builder (lib/graph/build.ts)
    -- consumes this and turns it into canonical entities + edges.
    CREATE TABLE IF NOT EXISTS document_extractions (
      document_id    TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      source_id      TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      entities_json  TEXT NOT NULL DEFAULT '[]',  -- [{name, type, role}]
      relations_json TEXT NOT NULL DEFAULT '[]',  -- [{from, to, type}] (names, resolved against entities_json)
      graphed        INTEGER NOT NULL DEFAULT 0,  -- 1 once lib/graph/build.ts has processed this row
      created_at     INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_extractions_pending ON document_extractions(source_id, graphed);

    -- Embedding vector per document (float32 blob) for semantic clustering
    -- and retrieval.
    CREATE TABLE IF NOT EXISTS document_embeddings (
      document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      source_id   TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      dim         INTEGER NOT NULL,
      vector      BLOB NOT NULL,
      model       TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    );

    -- Knowledge-graph nodes.
    CREATE TABLE IF NOT EXISTS entities (
      id            TEXT PRIMARY KEY,
      source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      type          TEXT NOT NULL,   -- person | organization | topic | project | event | location
      name          TEXT NOT NULL,
      key           TEXT NOT NULL,   -- normalized dedupe key
      email         TEXT,            -- for person nodes
      mention_count INTEGER NOT NULL DEFAULT 0,
      first_seen    INTEGER NOT NULL,
      last_seen     INTEGER NOT NULL,
      context_dim       INTEGER,        -- embedding of name+type+recent mention context, for resolution scoring
      context_embedding BLOB,
      UNIQUE(source_id, type, key)
    );
    CREATE INDEX IF NOT EXISTS idx_entities_source ON entities(source_id, type);
    CREATE INDEX IF NOT EXISTS idx_entities_email ON entities(source_id, email);

    -- Entities merged into a canonical entity during resolution. The loser's
    -- id/key stays queryable (redirect) instead of being deleted outright.
    CREATE TABLE IF NOT EXISTS entity_aliases (
      id            TEXT PRIMARY KEY,
      source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      alias_id      TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      canonical_id  TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      confidence    REAL NOT NULL,
      decided_by    TEXT NOT NULL,   -- 'rule' | 'llm'
      created_at    INTEGER NOT NULL,
      UNIQUE(alias_id)
    );

    -- Atomic facts extracted about an entity, each traceable to a document.
    CREATE TABLE IF NOT EXISTS observations (
      id          TEXT PRIMARY KEY,
      source_id   TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      entity_id   TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      text        TEXT NOT NULL,
      ts          INTEGER NOT NULL,
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_observations_entity ON observations(entity_id, ts DESC);

    -- Knowledge-graph edges, bi-temporal so a superseded fact stays in
    -- history instead of being overwritten.
    CREATE TABLE IF NOT EXISTS edges (
      id             TEXT PRIMARY KEY,
      source_id      TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      src_id         TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      dst_id         TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      type           TEXT NOT NULL,   -- emailed | works_at | discusses | co_occurs | part_of
      weight         REAL NOT NULL DEFAULT 1,
      valid_from     INTEGER NOT NULL,
      valid_to       INTEGER,                 -- NULL = still valid
      ingested_at    INTEGER NOT NULL,
      invalidated_by TEXT REFERENCES edges(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_edges_src ON edges(src_id, valid_to);
    CREATE INDEX IF NOT EXISTS idx_edges_dst ON edges(dst_id, valid_to);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_edges_live
      ON edges(source_id, src_id, dst_id, type) WHERE valid_to IS NULL;

    -- Semantic / deterministic clusters ("groups") over documents.
    CREATE TABLE IF NOT EXISTS groups (
      id            TEXT PRIMARY KEY,
      source_id     TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      kind          TEXT NOT NULL,   -- semantic | thread | domain | category
      label         TEXT NOT NULL,
      summary       TEXT,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      size          INTEGER NOT NULL DEFAULT 0,
      created_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_groups_source_kind ON groups(source_id, kind);

    CREATE TABLE IF NOT EXISTS group_members (
      group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      score       REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (group_id, document_id)
    );
    CREATE INDEX IF NOT EXISTS idx_group_members_document ON group_members(document_id);

    -- Per-source sync/enrichment bookkeeping.
    CREATE TABLE IF NOT EXISTS sync_state (
      source_id         TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
      last_synced_at    INTEGER,
      last_enriched_at  INTEGER,
      last_embedded_at  INTEGER,
      last_grouped_at   INTEGER,
      last_graph_built_at INTEGER,
      total_synced      INTEGER NOT NULL DEFAULT 0
    );

    -- Background job tracking (sync / enrich / embed / graph / cluster),
    -- polled by the UI for progress.
    CREATE TABLE IF NOT EXISTS jobs (
      id          TEXT PRIMARY KEY,
      source_id   TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      kind        TEXT NOT NULL,   -- sync | enrich | embed | graph | cluster
      status      TEXT NOT NULL DEFAULT 'running', -- running | done | error | cancelled
      total       INTEGER NOT NULL DEFAULT 0,
      done        INTEGER NOT NULL DEFAULT 0,
      message     TEXT,
      error       TEXT,
      started_at  INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source_id, started_at DESC);

    -- Small runtime-overridable settings (e.g. the chosen Ollama model),
    -- so switching models doesn't require editing .env.local + restarting.
    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Standalone full-text index over title + body (kept in sync on insert).
    CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
      document_id UNINDEXED, title, body, from_email
    );
  `);
}

export function now(): number {
  return Date.now();
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

/** Float32 vector <-> BLOB helpers. */
export function toBlob(vec: number[] | Float32Array): Buffer {
  return Buffer.from(new Float32Array(vec).buffer);
}

export function fromBlob(buf: Buffer): Float32Array {
  return new Float32Array(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
}
