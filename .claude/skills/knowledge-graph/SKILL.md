---
name: knowledge-graph
description: How MailMind's knowledge-graph engine works, and how to extend it safely — entity resolution (blocking/scoring/canonicalization), bi-temporal edges, and graph traversal. Use when adding a connector, a new entity/relation type, or debugging why two entities didn't merge (or merged when they shouldn't have).
---

# MailMind knowledge-graph engine

This skill documents `src/lib/graph/*` and the code that feeds it
(`src/lib/ai/extract.ts`, `src/lib/pipeline.ts`). It exists so future work on
the graph follows the same reasoning discipline the engine itself was built
with, instead of re-deriving it from scratch each time.

**Provenance:** the verification discipline below (a candidate fact is
*hypothesized*, then *adversarially checked* before it's trusted) adapts the
reasoning pipeline from
[`michaelwinczuk/knowledge-graph-reasoning`](https://github.com/michaelwinczuk/knowledge-graph-reasoning)
(Apache-2.0) — an Agent Skill for building/validating knowledge graphs. That
repo's `SKILL.md` targets an agent building a graph *by hand, one fact at a
time*, and ships Python `validate.py`/`traverse.py` scripts for that. MailMind
doesn't use that code — it needed a graph built from thousands of emails
automatically, not one Claude conversation at a time — but the same discipline
applies: **don't trust an extracted fact just because a model said it.** The
entity/relation/observation data shape also mirrors the MIT-licensed
[`shaneholloman/mcp-knowledge-graph`](https://github.com/shaneholloman/mcp-knowledge-graph)
MCP server. Neither repo is a runtime dependency; both informed the design.

## The pipeline, end to end

```
Gmail message
  → NormalizedDocument           (connectors/gmail.ts)
  → documents + participants     (documents.ts — from/to/cc, entity_id NULL for now)
  → document_analysis            (ai/extract.ts — LLM: category, summary, entities[], relations[])
  → document_extractions         (raw entities[]/relations[] the LLM found, graphed=0)
  → entities + edges             (graph/build.ts — turns extractions into graph nodes/edges)
  → entity_aliases               (graph/resolve.ts — batch dedupe pass)
```

`graph/build.ts` runs in two passes every time the "graph" job fires:

1. **Participants → person entities.** Every From/To/Cc header becomes a
   `person` entity via exact-email matching — this is ground truth, not a
   model guess, and it's *always* correct. "emailed" edges accumulate weight
   per repeated sender→recipient pair.
2. **Extractions → everything else.** For each ungraphed
   `document_extractions` row, entity mentions resolve through
   `findOrCreateEntity` (cheap, rule-only — see below) and relations become
   edges through `upsertEdge`.

Then **one batch pass**, `resolveAllEntities`, dedupes across the *whole*
entity set for the source — catching near-duplicates created at different
times that per-document resolution couldn't see coming.

## Why two resolution tiers, not one

A single mention only ever gets compared against a handful of same-type,
same-prefix candidates (`findOrCreateEntity`'s blocking step) — cheap enough
to run inline during ingestion, tight enough (`>= 0.92` name similarity) that
it only catches near-certain repeats. Everything softer is deliberately left
for `resolveAllEntities`, which can afford a context-embedding comparison and,
for the truly ambiguous 0.72–0.88 band, an LLM adjudication call. Collapsing
these into one tier means either ingestion gets slow (an LLM call per mention)
or the batch pass gets sloppy (auto-merging on name similarity alone, which
merges unrelated people who happen to share a name). Keep the split.

## The adversarial-verification discipline

The failure mode a knowledge graph least recovers from is a **wrong merge**:
once two different people's history gets blended into one node, every graph
query downstream is quietly wrong, and there's no signal telling you so.
Missing a merge (leaving a true duplicate as two nodes) is cheap to fix later;
merging two different entities is not. So every merge decision in this
codebase is asymmetric on purpose:

- `>= 0.88` combined score → merge without asking anyone (rule and
  embedding agree strongly).
- `0.72–0.88` → an LLM call whose prompt (`resolve.ts` → `adjudicate`)
  explicitly asks it to be conservative and to prefer "not the same" when
  unsure — the LLM's job here is to refute the merge, not confirm it.
- `< 0.72` or an Ollama failure mid-check → **don't merge.** `resolveAllEntities`
  degrades to name-only scoring rather than throwing when embeddings are
  unavailable (see `ensureContextEmbeddings`), but it never upgrades a
  low-confidence pair into a merge just because the LLM path failed.

If you add a new entity type or relation type, keep this asymmetry. A
false-negative (two nodes that should be one) is a `resolveAllEntities` bug
report; a false-positive (one node that should be two) corrupts data
silently.

## Bi-temporal edges: accumulate vs. supersede

`edges.valid_from`/`valid_to`/`invalidated_by` exist because not every
relation behaves the same way over time:

- **Accumulative** (`emailed`, `discusses`, `co_occurs`, `attends`,
  `part_of`): repeated evidence just raises confidence. `upsertEdge` bumps
  `weight` on the existing live edge; it never creates a second live edge for
  the same `(src, dst, type)`.
- **Exclusive** (`works_at`, tracked in `EXCLUSIVE_RELATION_TYPES` in
  `build.ts`): a person has *one* current employer. When the extracted target
  changes, the old edge is closed (`valid_to = now`, `invalidated_by = <new
  edge id>`) and a new live edge opens — the old fact isn't deleted, so "who
  did Alice work for as of March" is still answerable via the `asOf` param on
  `graph/query.ts`'s `neighborhood`/`graphSnapshot`.

**Ordering matters here**: `invalidated_by` is a foreign key SQLite enforces
immediately (not deferred), so the new edge must be `INSERT`ed *before* the
old edge's `UPDATE` references its id — get this backwards and every
supersede throws `FOREIGN KEY constraint failed`. (This exact bug shipped
once; `scripts/selftest.ts`'s "upsertEdge: exclusive relation types
supersede" check exists specifically to catch it again.)

If you add a new relation type, decide which bucket it belongs in before
wiring it up — don't default to accumulative just because it's less code.

## Extending this safely

- **New entity/relation type**: add it to the enums in `src/lib/ai/schemas.ts`
  (`ENTITY_TYPES`/`RELATION_TYPES`), decide accumulative vs. exclusive, add a
  color in `GraphCanvas.tsx`'s `TYPE_COLORS` if it's an entity type. Nothing
  else needs to change — resolution and traversal are type-generic.
- **New connector** (Slack, Calendar, ...): implement `Connector` in
  `src/lib/connectors/types.ts`, register it in `connectors/registry.ts`.
  `documents`/`participants`/the whole graph layer are already
  connector-agnostic — a Slack message becomes a `kind: "message"` document
  and flows through the identical pipeline.
- **Debugging a bad merge**: check `entity_aliases.decided_by` — `'rule'`
  means the score crossed 0.88 without an LLM in the loop; `'llm'` means
  `adjudicate` said yes. Query `entity_aliases WHERE canonical_id = ?` to see
  everything merged into a node.
- **Before touching `resolveAllEntities` or `upsertEdge`**: run
  `npm run selftest` first, then again after — it exercises exact-match
  dedupe, fuzzy auto-merge, and the exclusive-edge supersede path with no
  Ollama dependency, so a regression here fails fast instead of surfacing as
  a corrupted graph three weeks of synced mail later.
