import { db, now, newId, toBlob, fromBlob } from "./../db";
import { chatJson, embed } from "./../ollama";
import { ADJUDICATE_SCHEMA, type AdjudicateResult, type EntityType } from "./../ai/schemas";
import { cosineSimilarity, jaroWinkler, normalizeKey } from "./similarity";

export { normalizeKey };

export type EntityCandidate = { name: string; type: EntityType; role: string; email?: string };

export type EntityRow = {
  id: string;
  source_id: string;
  type: string;
  name: string;
  key: string;
  email: string | null;
  mention_count: number;
  first_seen: number;
  last_seen: number;
  context_dim: number | null;
  context_embedding: Buffer | null;
};

function candidateKey(c: EntityCandidate): string {
  if (c.type === "person" && c.email) return c.email.toLowerCase().trim();
  return normalizeKey(c.name);
}

/** The entity id an id currently resolves to, following one merge redirect. */
export function canonicalEntityId(id: string): string {
  const row = db()
    .prepare(`SELECT canonical_id FROM entity_aliases WHERE alias_id = ?`)
    .get(id) as { canonical_id: string } | undefined;
  return row?.canonical_id ?? id;
}

/**
 * Cheap, rule-only resolution used at ingestion time (called once per
 * extracted entity mention while building the graph). Exact key match wins
 * outright; a tight name-similarity threshold catches near-duplicates
 * created earlier in the same run. Anything softer is left for the batch
 * pass in `resolveAllEntities`, which can afford an LLM call.
 */
export function findOrCreateEntity(
  sourceId: string,
  candidate: EntityCandidate,
  documentId: string,
  ts: number,
): string {
  const conn = db();
  const key = candidateKey(candidate);

  const exact = conn
    .prepare(`SELECT * FROM entities WHERE source_id = ? AND type = ? AND key = ?`)
    .get(sourceId, candidate.type, key) as EntityRow | undefined;

  let entityId: string;
  if (exact) {
    entityId = exact.id;
    touchEntity(entityId, ts);
  } else {
    const prefix = key.slice(0, 4);
    const candidates = conn
      .prepare(
        `SELECT * FROM entities WHERE source_id = ? AND type = ? AND key LIKE ? LIMIT 25`,
      )
      .all(sourceId, candidate.type, `${prefix}%`) as EntityRow[];
    const best = candidates
      .map((row) => ({ row, score: jaroWinkler(candidate.name, row.name) }))
      .sort((a, b) => b.score - a.score)[0];

    if (best && best.score >= 0.92) {
      entityId = best.row.id;
      touchEntity(entityId, ts);
    } else {
      entityId = newId("ent");
      conn
        .prepare(
          `INSERT INTO entities (id, source_id, type, name, key, email, mention_count, first_seen, last_seen)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(entityId, sourceId, candidate.type, candidate.name, key, candidate.email ?? null, ts, ts);
    }
  }

  conn
    .prepare(
      `INSERT INTO observations (id, source_id, entity_id, document_id, text, ts, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(newId("obs"), sourceId, entityId, documentId, candidate.role || candidate.name, ts, now());

  return entityId;
}

function touchEntity(entityId: string, ts: number) {
  db()
    .prepare(
      `UPDATE entities SET mention_count = mention_count + 1,
       first_seen = MIN(first_seen, ?), last_seen = MAX(last_seen, ?) WHERE id = ?`,
    )
    .run(ts, ts, entityId);
}

async function ensureContextEmbeddings(entities: EntityRow[]): Promise<void> {
  const missing = entities.filter((e) => !e.context_embedding);
  if (missing.length === 0) return;

  const conn = db();
  const update = conn.prepare(
    `UPDATE entities SET context_dim = ?, context_embedding = ? WHERE id = ?`,
  );
  const BATCH = 32;
  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    let vectors: number[][];
    try {
      vectors = await embed(batch.map((e) => `${e.name} (${e.type})`));
    } catch {
      // Ollama unavailable — resolution still works via name-only scoring
      // (see scorePair), just without the embedding-similarity signal.
      return;
    }
    batch.forEach((e, idx) => {
      const vec = vectors[idx];
      e.context_embedding = toBlob(vec);
      e.context_dim = vec.length;
      update.run(vec.length, toBlob(vec), e.id);
    });
  }
}

function bucketKey(key: string): string {
  return key.slice(0, 3);
}

async function scorePair(a: EntityRow, b: EntityRow): Promise<number> {
  const nameScore = jaroWinkler(a.name, b.name);
  if (a.context_embedding && b.context_embedding) {
    const vecScore = cosineSimilarity(fromBlob(a.context_embedding), fromBlob(b.context_embedding));
    return 0.5 * nameScore + 0.5 * vecScore;
  }
  return nameScore;
}

async function adjudicate(a: EntityRow, b: EntityRow): Promise<AdjudicateResult> {
  return chatJson<AdjudicateResult>({
    system:
      "You resolve entity duplicates for a personal knowledge graph built from emails. Be conservative: only say 'same' when you are confident, since a wrong merge corrupts the graph.",
    prompt: `Entity A: "${a.name}" (type: ${a.type}, seen ${a.mention_count} times, email: ${a.email ?? "none"})\nEntity B: "${b.name}" (type: ${b.type}, seen ${b.mention_count} times, email: ${b.email ?? "none"})\n\nDo A and B refer to the same real-world ${a.type}?`,
    schema: ADJUDICATE_SCHEMA,
  });
}

function mergeEntities(loser: EntityRow, winner: EntityRow, confidence: number, decidedBy: string) {
  const conn = db();
  const merge = conn.transaction(() => {
    conn
      .prepare(
        `INSERT INTO entity_aliases (id, source_id, alias_id, canonical_id, confidence, decided_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(alias_id) DO UPDATE SET canonical_id = excluded.canonical_id,
           confidence = excluded.confidence, decided_by = excluded.decided_by`,
      )
      .run(newId("alias"), loser.source_id, loser.id, winner.id, confidence, decidedBy, now());

    // Fix any chain: entities that pointed at `loser` now point at `winner`.
    conn
      .prepare(`UPDATE entity_aliases SET canonical_id = ? WHERE canonical_id = ?`)
      .run(winner.id, loser.id);

    conn.prepare(`UPDATE participants SET entity_id = ? WHERE entity_id = ?`).run(winner.id, loser.id);
    conn.prepare(`UPDATE observations SET entity_id = ? WHERE entity_id = ?`).run(winner.id, loser.id);
    conn.prepare(`UPDATE edges SET src_id = ? WHERE src_id = ?`).run(winner.id, loser.id);
    conn.prepare(`UPDATE edges SET dst_id = ? WHERE dst_id = ?`).run(winner.id, loser.id);
    // Drop self-loops created by the repoint above.
    conn.prepare(`DELETE FROM edges WHERE src_id = dst_id AND source_id = ?`).run(winner.source_id);

    conn
      .prepare(
        `UPDATE entities SET mention_count = mention_count + ?,
         first_seen = MIN(first_seen, ?), last_seen = MAX(last_seen, ?) WHERE id = ?`,
      )
      .run(loser.mention_count, loser.first_seen, loser.last_seen, winner.id);
  });
  merge();
}

export type ResolveSummary = { comparedPairs: number; llmCalls: number; merged: number };

/**
 * Batch dedupe pass over every entity of a source: blocking by type + key
 * prefix, scoring by name similarity + context-embedding cosine, LLM
 * adjudication only for the 0.72-0.88 borderline band.
 */
export async function resolveAllEntities(sourceId: string): Promise<ResolveSummary> {
  const conn = db();
  const aliasedIds = new Set(
    (conn.prepare(`SELECT alias_id FROM entity_aliases WHERE source_id = ?`).all(sourceId) as {
      alias_id: string;
    }[]).map((r) => r.alias_id),
  );
  const entities = (
    conn.prepare(`SELECT * FROM entities WHERE source_id = ?`).all(sourceId) as EntityRow[]
  ).filter((e) => !aliasedIds.has(e.id));

  await ensureContextEmbeddings(entities);

  const byTypeAndBucket = new Map<string, EntityRow[]>();
  for (const e of entities) {
    const k = `${e.type}:${bucketKey(e.key)}`;
    const list = byTypeAndBucket.get(k) ?? [];
    list.push(e);
    byTypeAndBucket.set(k, list);
  }

  const merged = new Set<string>();
  let comparedPairs = 0;
  let llmCalls = 0;
  let mergedCount = 0;

  for (const bucket of byTypeAndBucket.values()) {
    if (bucket.length < 2) continue;
    for (let i = 0; i < bucket.length; i++) {
      const a = bucket[i];
      if (merged.has(a.id)) continue;
      for (let j = i + 1; j < bucket.length; j++) {
        const b = bucket[j];
        if (merged.has(b.id)) continue;
        comparedPairs++;

        const score = await scorePair(a, b);
        let shouldMerge = false;
        let confidence = score;
        let decidedBy = "rule";

        if (score >= 0.88) {
          shouldMerge = true;
        } else if (score >= 0.72) {
          llmCalls++;
          try {
            const verdict = await adjudicate(a, b);
            shouldMerge = verdict.same && verdict.confidence >= 0.5;
            confidence = verdict.confidence;
            decidedBy = "llm";
          } catch {
            shouldMerge = false; // Ollama hiccup — stay conservative, leave separate.
          }
        }

        if (shouldMerge) {
          const [winner, loser] =
            a.mention_count >= b.mention_count ? [a, b] : [b, a];
          mergeEntities(loser, winner, confidence, decidedBy);
          merged.add(loser.id);
          mergedCount++;
          if (loser.id === a.id) break; // `a` no longer exists as a live node
        }
      }
    }
  }

  return { comparedPairs, llmCalls, merged: mergedCount };
}
