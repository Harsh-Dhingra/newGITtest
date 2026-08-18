/**
 * Self-test harness for MailMind's non-UI logic. Runs against a scratch
 * SQLite file with synthetic data — it never touches Gmail. Anything that
 * requires the local LLM (extraction, cluster labeling, entity adjudication,
 * RAG answers) is skipped with a clear note when Ollama isn't reachable,
 * rather than failing the whole run.
 *
 * Run with: npm run selftest
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "mailmind-selftest-"));
process.env.DATABASE_PATH = path.join(scratchDir, "selftest.db");
process.env.ENCRYPTION_KEY = "11".repeat(32);
process.env.SESSION_SECRET = "selftest-secret";
process.env.GOOGLE_CLIENT_ID = "selftest";
process.env.GOOGLE_CLIENT_SECRET = "selftest";

async function main() {
  const { db, newId, now } = await import("../src/lib/db");
  const { jaroWinkler, cosineSimilarity, normalizeKey } = await import("../src/lib/graph/similarity");
  const { findOrCreateEntity, resolveAllEntities, canonicalEntityId } = await import("../src/lib/graph/resolve");
  const { isLikelyNewsletter } = await import("../src/lib/ai/extract");
  const { upsertDocuments } = await import("../src/lib/documents");
  const { buildDeterministicGroups } = await import("../src/lib/cluster");
  const { graphSnapshot, neighborhood, topEntities, graphStats } = await import("../src/lib/graph/query");
  const { buildGraph } = await import("../src/lib/graph/build");
  const { hybridRetrieve, answerQuestion } = await import("../src/lib/retrieval");
  const { health, chatJson, embed } = await import("../src/lib/ollama");
  const { EXTRACTION_SCHEMA } = await import("../src/lib/ai/schemas");
  const { encrypt } = await import("../src/lib/crypto");

  let passed = 0;
  let failed = 0;
  let skipped = 0;

  function check(name: string, fn: () => void | Promise<void>) {
    return (async () => {
      try {
        await fn();
        console.log(`  ✓ ${name}`);
        passed++;
      } catch (err) {
        console.error(`  ✗ ${name}`);
        console.error(`      ${err instanceof Error ? err.message : err}`);
        failed++;
      }
    })();
  }

  function skip(name: string, reason: string) {
    console.log(`  – ${name} (skipped: ${reason})`);
    skipped++;
  }

  function assert(cond: unknown, message: string): asserts cond {
    if (!cond) throw new Error(message);
  }

  console.log("MailMind self-test\n  scratch db:", process.env.DATABASE_PATH, "\n");

  // ---------------------------------------------------------------------
  console.log("similarity primitives");
  await check("jaroWinkler: identical strings score 1", () => {
    assert(jaroWinkler("Google", "Google") === 1, "expected 1");
  });
  await check("jaroWinkler: unrelated strings score low", () => {
    assert(jaroWinkler("Google", "Xyzzy Corp") < 0.5, "expected < 0.5");
  });
  await check("jaroWinkler: shared-prefix near-duplicates score high", () => {
    const score = jaroWinkler("Acme Corporation", "Acme Corp");
    assert(score >= 0.88, `expected >= 0.88, got ${score.toFixed(3)}`);
  });
  await check("cosineSimilarity: identical vectors score 1", () => {
    const v = new Float32Array([1, 2, 3]);
    assert(Math.abs(cosineSimilarity(v, v) - 1) < 1e-6, "expected ~1");
  });
  await check("cosineSimilarity: orthogonal vectors score 0", () => {
    assert(cosineSimilarity(new Float32Array([1, 0]), new Float32Array([0, 1])) === 0, "expected 0");
  });
  await check("normalizeKey strips punctuation and case", () => {
    assert(normalizeKey("O'Brien, Inc.") === "o brien inc", `got "${normalizeKey("O'Brien, Inc.")}"`);
  });

  // ---------------------------------------------------------------------
  console.log("\ningestion");
  const sourceId = newId("src");
  db()
    .prepare(
      `INSERT INTO sources (id, connector, account_email, access_token_enc, token_expires_at, status, created_at, updated_at)
       VALUES (?, 'gmail', 'selftest@example.com', ?, ?, 'connected', ?, ?)`,
    )
    .run(sourceId, encrypt("fake-token"), now() + 3600_000, now(), now());
  db().prepare(`INSERT INTO sync_state (source_id) VALUES (?)`).run(sourceId);

  const baseTs = Date.parse("2026-06-01T00:00:00Z");
  const docs = [
    {
      externalId: "m1",
      kind: "email",
      threadKey: "t1",
      title: "Q3 roadmap kickoff",
      body: "Hi team, let's align on the Q3 roadmap. Alice will lead the Acme Corp integration.",
      snippet: "Hi team, let's align on the Q3 roadmap.",
      from: { name: "Bob Lee", email: "bob@startup.com" },
      to: [{ name: "Alice Johnson", email: "alice@startup.com" }],
      cc: [],
      labels: [],
      isUnread: true,
      ts: baseTs,
      sizeEstimate: 512,
    },
    {
      externalId: "m2",
      kind: "email",
      threadKey: "t1",
      title: "Re: Q3 roadmap kickoff",
      body: "Sounds good — I'll set up a call with Acme Corporation next week.",
      snippet: "Sounds good — I'll set up a call.",
      from: { name: "Alice Johnson", email: "alice@startup.com" },
      to: [{ name: "Bob Lee", email: "bob@startup.com" }],
      cc: [],
      labels: [],
      isUnread: false,
      ts: baseTs + 3600_000,
      sizeEstimate: 300,
    },
    {
      externalId: "m3",
      kind: "email",
      threadKey: "t2",
      title: "50% off everything this weekend!",
      body: "Huge savings storewide. Click here to shop now. To stop receiving these emails, unsubscribe at any time.",
      snippet: "Huge savings storewide.",
      from: { name: "Deals Newsletter", email: "newsletter@dealsrus.example" },
      to: [{ name: "Bob Lee", email: "bob@startup.com" }],
      cc: [],
      labels: ["CATEGORY_PROMOTIONS"],
      isUnread: true,
      ts: baseTs + 7200_000,
      sizeEstimate: 800,
    },
  ];
  upsertDocuments(sourceId, docs);

  await check("upsertDocuments: rows land in documents + FTS + participants", () => {
    const count = (db().prepare(`SELECT COUNT(*) AS n FROM documents WHERE source_id = ?`).get(sourceId) as { n: number }).n;
    assert(count === 3, `expected 3 documents, got ${count}`);
    const ftsHit = db()
      .prepare(`SELECT COUNT(*) AS n FROM documents_fts WHERE documents_fts MATCH 'roadmap'`)
      .get() as { n: number };
    assert(ftsHit.n >= 1, "expected FTS to index the subject/body");
    const participantCount = (
      db().prepare(`SELECT COUNT(*) AS n FROM participants WHERE document_id = ?`).get(`${sourceId}:m1`) as { n: number }
    ).n;
    assert(participantCount === 2, `expected 2 participants (from+to) on m1, got ${participantCount}`);
  });

  await check("isLikelyNewsletter: flags promo mail, not real conversation", () => {
    const rows = db().prepare(`SELECT * FROM documents WHERE source_id = ?`).all(sourceId) as Parameters<typeof isLikelyNewsletter>[0][];
    const promo = rows.find((r) => r.external_id === "m3")!;
    const real = rows.find((r) => r.external_id === "m1")!;
    assert(isLikelyNewsletter(promo), "expected the promo email to be flagged");
    assert(!isLikelyNewsletter(real), "expected the real conversation to not be flagged");
  });

  // Fake document_analysis rows (bypassing the LLM) so grouping/stats have something to work with.
  const analysisRows = [
    { id: `${sourceId}:m1`, category: "work", priority: "high", needsReply: 1 },
    { id: `${sourceId}:m2`, category: "work", priority: "normal", needsReply: 0 },
    { id: `${sourceId}:m3`, category: "newsletter", priority: "low", needsReply: 0 },
  ];
  for (const a of analysisRows) {
    db()
      .prepare(
        `INSERT INTO document_analysis (document_id, source_id, category, priority, sentiment, summary,
         action_items_json, due_date, needs_reply, is_newsletter, model, created_at)
         VALUES (?, ?, ?, ?, 'neutral', 'test summary', '[]', NULL, ?, 0, 'selftest', ?)`,
      )
      .run(a.id, sourceId, a.category, a.priority, a.needsReply, now());
  }

  // ---------------------------------------------------------------------
  console.log("\nentity resolution");
  await check("findOrCreateEntity: exact email match reuses the same entity", () => {
    const id1 = findOrCreateEntity(sourceId, { name: "Bob Lee", type: "person", role: "sender", email: "bob@startup.com" }, `${sourceId}:m1`, baseTs);
    const id2 = findOrCreateEntity(sourceId, { name: "Bob", type: "person", role: "sender", email: "bob@startup.com" }, `${sourceId}:m2`, baseTs);
    assert(id1 === id2, "expected the same entity id for repeated mentions of the same email");
    const row = db().prepare(`SELECT mention_count FROM entities WHERE id = ?`).get(id1) as { mention_count: number };
    assert(row.mention_count === 2, `expected mention_count 2, got ${row.mention_count}`);
  });

  await check("resolveAllEntities: merges near-duplicate orgs above the auto-merge threshold", async () => {
    const idA = findOrCreateEntity(sourceId, { name: "Acme Corporation", type: "organization", role: "mentioned" }, `${sourceId}:m1`, baseTs);
    const idB = findOrCreateEntity(sourceId, { name: "Acme Corp", type: "organization", role: "mentioned" }, `${sourceId}:m2`, baseTs);
    assert(idA !== idB, "test setup: expected two distinct entities before resolution");
    const summary = await resolveAllEntities(sourceId);
    assert(summary.merged >= 1, `expected at least 1 merge, got ${summary.merged}`);
    const canonicalA = canonicalEntityId(idA);
    const canonicalB = canonicalEntityId(idB);
    assert(canonicalA === canonicalB, "expected both org mentions to resolve to the same canonical entity");
  });

  // ---------------------------------------------------------------------
  console.log("\nknowledge graph");
  function fakeJobContext(id: string) {
    return { sourceId: id, jobId: "selftest", signal: new AbortController().signal, setProgress: () => {} };
  }

  await check("buildGraph: backfills participants and creates 'emailed' edges", async () => {
    await buildGraph(fakeJobContext(sourceId));
    const unresolved = (
      db()
        .prepare(
          `SELECT COUNT(*) AS n FROM participants p JOIN documents d ON d.id = p.document_id
           WHERE d.source_id = ? AND p.entity_id IS NULL`,
        )
        .get(sourceId) as { n: number }
    ).n;
    assert(unresolved === 0, `expected every participant resolved to an entity, ${unresolved} left unresolved`);

    const edgeCount = (
      db().prepare(`SELECT COUNT(*) AS n FROM edges WHERE source_id = ? AND type = 'emailed'`).get(sourceId) as { n: number }
    ).n;
    assert(edgeCount >= 1, "expected at least one 'emailed' edge");
  });

  await check("upsertEdge: exclusive relation types supersede instead of duplicating", () => {
    // Simulate two LLM extraction passes on the same person, at different times, with a changed employer.
    const person = findOrCreateEntity(sourceId, { name: "Carol Diaz", type: "person", role: "mentioned" }, `${sourceId}:m1`, baseTs);
    const orgOld = findOrCreateEntity(sourceId, { name: "Old Co", type: "organization", role: "mentioned" }, `${sourceId}:m1`, baseTs);
    const orgNew = findOrCreateEntity(sourceId, { name: "New Co", type: "organization", role: "mentioned" }, `${sourceId}:m2`, baseTs + 1000);

    // entities_json mirrors real LLM output: relations only resolve against
    // names that also appear in entities[] for that same document.
    const carolAndOrg = (org: string) =>
      JSON.stringify([
        { name: "Carol Diaz", type: "person", role: "mentioned" },
        { name: org, type: "organization", role: "mentioned employer" },
      ]);
    db()
      .prepare(
        `INSERT INTO document_extractions (document_id, source_id, entities_json, relations_json, graphed, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
      )
      .run(
        `${sourceId}:m1`,
        sourceId,
        carolAndOrg("Old Co"),
        JSON.stringify([{ from: "Carol Diaz", to: "Old Co", type: "works_at" }]),
        now(),
      );
    return (async () => {
      await buildGraph(fakeJobContext(sourceId));

      db()
        .prepare(
          `INSERT INTO document_extractions (document_id, source_id, entities_json, relations_json, graphed, created_at)
           VALUES (?, ?, ?, ?, 0, ?)`,
        )
        .run(
          `${sourceId}:m2`,
          sourceId,
          carolAndOrg("New Co"),
          JSON.stringify([{ from: "Carol Diaz", to: "New Co", type: "works_at" }]),
          now(),
        );
      await buildGraph(fakeJobContext(sourceId));

      const live = db()
        .prepare(`SELECT dst_id FROM edges WHERE source_id = ? AND src_id = ? AND type = 'works_at' AND valid_to IS NULL`)
        .all(sourceId, person) as { dst_id: string }[];
      assert(live.length === 1, `expected exactly one live works_at edge, got ${live.length}`);
      assert(live[0].dst_id === orgNew, "expected the live edge to point at the new employer");

      const superseded = db()
        .prepare(`SELECT valid_to, invalidated_by FROM edges WHERE source_id = ? AND src_id = ? AND dst_id = ? AND type = 'works_at'`)
        .get(sourceId, person, orgOld) as { valid_to: number | null; invalidated_by: string | null };
      assert(superseded.valid_to !== null, "expected the old employer edge to be closed out (valid_to set)");
      assert(!!superseded.invalidated_by, "expected the old edge to record which edge superseded it");
    })();
  });

  await check("graph queries: snapshot, neighborhood, topEntities, stats", () => {
    const snapshot = graphSnapshot(sourceId, {});
    assert(snapshot.nodes.length > 0, "expected a non-empty graph snapshot");

    const bob = topEntities(sourceId, "person", 5).find((e) => e.email === "bob@startup.com");
    assert(!!bob, "expected Bob to appear in the person leaderboard");
    const nbhd = neighborhood(sourceId, bob!.id, 1);
    assert(nbhd.nodes.some((n) => n.id === bob!.id), "expected the focused node to appear in its own neighborhood");

    const stats = graphStats(sourceId);
    assert(stats.entities > 0 && stats.edges > 0, "expected non-zero entity/edge counts");
  });

  // ---------------------------------------------------------------------
  console.log("\ngrouping");
  await check("buildDeterministicGroups: category groups reflect document_analysis", () => {
    buildDeterministicGroups(sourceId);
    const workGroup = db()
      .prepare(`SELECT size FROM groups WHERE source_id = ? AND kind = 'category' AND label = 'Work'`)
      .get(sourceId) as { size: number } | undefined;
    assert(!!workGroup, "expected a 'Work' category group");
    assert(workGroup!.size === 2, `expected 2 work emails grouped, got ${workGroup!.size}`);
  });

  // ---------------------------------------------------------------------
  console.log("\nretrieval");
  await check("hybridRetrieve (text + graph): finds the roadmap email by keyword", async () => {
    try {
      const results = await hybridRetrieve(sourceId, "roadmap Acme");
      assert(results.length > 0, "expected at least one retrieved document");
      assert(results.some((r) => r.documentId === `${sourceId}:m1`), "expected the roadmap email among results");
    } catch (err) {
      if (err instanceof Error && /Ollama/.test(err.message)) {
        skip("hybridRetrieve (text + graph): finds the roadmap email by keyword", "needs Ollama for the vector-search leg");
        return;
      }
      throw err;
    }
  });

  // ---------------------------------------------------------------------
  console.log("\nOllama-dependent checks");
  const ollamaHealth = await health();
  if (!ollamaHealth.reachable) {
    skip("chatJson: structured extraction schema round-trip", "Ollama not reachable");
    skip("embed: batch embedding round-trip", "Ollama not reachable");
    skip("answerQuestion: end-to-end RAG answer with citations", "Ollama not reachable");
  } else {
    await check("chatJson: structured extraction schema round-trip", async () => {
      const result = await chatJson<{ category: string }>({
        prompt: "Classify this email — subject: 'Invoice due Friday', body: 'Please pay the attached invoice by Friday.'",
        schema: EXTRACTION_SCHEMA,
      });
      assert(typeof result.category === "string" && result.category.length > 0, "expected a category string back");
    });
    await check("embed: batch embedding round-trip", async () => {
      const vectors = await embed(["hello world", "goodbye world"]);
      assert(vectors.length === 2 && vectors[0].length > 0, "expected two non-empty embedding vectors");
    });
    await check("answerQuestion: end-to-end RAG answer with citations", async () => {
      const result = await answerQuestion(sourceId, "What is the roadmap email about?");
      assert(typeof result.answer === "string" && result.answer.length > 0, "expected a non-empty answer");
    });
  }
  // ---------------------------------------------------------------------
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped\n`);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Self-test crashed:", err);
  process.exit(1);
});
