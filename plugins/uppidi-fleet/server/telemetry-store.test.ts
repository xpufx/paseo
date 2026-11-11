import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  TokenUsageStore,
  RESOLUTION_SPECS,
  setTokenUsageStorePathForTest,
  clearTokenUsageStoresForTest,
  recordTurnTokenUsage,
  handleUppidiTokenUsageQuery,
  classifyTurnIdleMaintenance,
} from "./telemetry-store.js";

describe("Fixed-Window Token Usage Store & RRD Rollup (#1538)", () => {
  let tempDir: string;
  let testFile: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "uppidi-rrd-test-"));
    testFile = path.join(tempDir, "token-usage-rrd.json");
    setTokenUsageStorePathForTest(testFile);
    clearTokenUsageStoresForTest();
  });

  afterEach(async () => {
    setTokenUsageStorePathForTest(null);
    clearTokenUsageStoresForTest();
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
  });

  test("slot math calculates fixed intervals and retention constants correctly", () => {
    assert.equal(RESOLUTION_SPECS["5m"].durationMs, 5 * 60 * 1000);
    assert.equal(RESOLUTION_SPECS["5m"].slotCount, 288);
    assert.equal(RESOLUTION_SPECS["5m"].retentionMs, 24 * 60 * 60 * 1000);

    assert.equal(RESOLUTION_SPECS["1h"].durationMs, 60 * 60 * 1000);
    assert.equal(RESOLUTION_SPECS["1h"].slotCount, 168);
    assert.equal(RESOLUTION_SPECS["1h"].retentionMs, 7 * 24 * 60 * 60 * 1000);

    assert.equal(RESOLUTION_SPECS["1d"].durationMs, 24 * 60 * 60 * 1000);
    assert.equal(RESOLUTION_SPECS["1d"].slotCount, 30);
    assert.equal(RESOLUTION_SPECS["1d"].retentionMs, 30 * 24 * 60 * 60 * 1000);

    const baseTime = Date.parse("2026-11-11T10:17:42.123Z");
    const slot5m = Math.floor(baseTime / (5 * 60 * 1000)) * (5 * 60 * 1000);
    assert.equal(new Date(slot5m).toISOString(), "2026-11-11T10:15:00.000Z");

    const slot1h = Math.floor(baseTime / (60 * 60 * 1000)) * (60 * 60 * 1000);
    assert.equal(new Date(slot1h).toISOString(), "2026-11-11T10:00:00.000Z");

    const slot1d = Math.floor(baseTime / (24 * 60 * 60 * 1000)) * (24 * 60 * 60 * 1000);
    assert.equal(new Date(slot1d).toISOString(), "2026-11-11T00:00:00.000Z");
  });

  test("recordTurn aggregates metrics into all 3 resolutions (5m, 1h, 1d)", async () => {
    const store = new TokenUsageStore(testFile);
    const turnTimestamp = Date.parse("2026-11-11T12:34:56.000Z");

    await store.recordTurn({
      timestamp: turnTimestamp,
      repo: "xpufx-org/paseo",
      agentId: "agent-worker-1",
      role: "worker",
      isIdleMaintenance: false,
      promptTokens: 1000,
      completionTokens: 200,
      cachedTokens: 500,
      reasoningTokens: 50,
      totalTokens: 1250,
      costUsd: 0.0055,
      durationMs: 3200,
    });

    assert.equal(store.getSlotCount("5m"), 1);
    assert.equal(store.getSlotCount("1h"), 1);
    assert.equal(store.getSlotCount("1d"), 1);

    const query5m = store.query({ resolution: "5m" }, turnTimestamp);
    assert.equal(query5m.ok, true);
    assert.equal(query5m.buckets.length, 1);
    assert.equal(query5m.buckets[0]?.slotStart, "2026-11-11T12:30:00.000Z");
    assert.equal(query5m.buckets[0]?.promptTokens, 1000);
    assert.equal(query5m.buckets[0]?.completionTokens, 200);
    assert.equal(query5m.buckets[0]?.cachedTokens, 500);
    assert.equal(query5m.buckets[0]?.reasoningTokens, 50);
    assert.equal(query5m.buckets[0]?.turnCount, 1);
    assert.equal(query5m.buckets[0]?.durationMs, 3200);
    assert.equal(query5m.buckets[0]?.costUsd, 0.0055);

    const query1h = store.query({ resolution: "1h" }, turnTimestamp);
    assert.equal(query1h.buckets[0]?.slotStart, "2026-11-11T12:00:00.000Z");

    const query1d = store.query({ resolution: "1d" }, turnTimestamp);
    assert.equal(query1d.buckets[0]?.slotStart, "2026-11-11T00:00:00.000Z");
  });

  test("dimensional grouping isolates repo, agentId, role, and idle vs. active turns", async () => {
    const store = new TokenUsageStore(testFile);
    const turnTimestamp = Date.parse("2026-11-11T14:05:00.000Z");

    // 1. Worker active task execution
    await store.recordTurn({
      timestamp: turnTimestamp,
      repo: "xpufx-org/paseo",
      agentId: "worker-1",
      role: "worker",
      isIdleMaintenance: false,
      promptTokens: 2000,
      completionTokens: 500,
      cachedTokens: 1000,
      costUsd: 0.01,
      durationMs: 5000,
    });

    // 2. Orchestrator idle maintenance sweep
    await store.recordTurn({
      timestamp: turnTimestamp + 1000,
      repo: "xpufx-org/paseo",
      agentId: "orch-1",
      role: "orchestrator",
      isIdleMaintenance: true,
      promptTokens: 500,
      completionTokens: 100,
      cachedTokens: 200,
      costUsd: 0.002,
      durationMs: 1200,
    });

    // 3. Front-desk idle heartbeat in another repo
    await store.recordTurn({
      timestamp: turnTimestamp + 2000,
      repo: "xpufx-org/platform",
      agentId: "frontdesk-1",
      role: "front-desk",
      isIdleMaintenance: true,
      promptTokens: 300,
      completionTokens: 50,
      cachedTokens: 100,
      costUsd: 0.001,
      durationMs: 800,
    });

    // Query all in 1h slot
    const all = store.query({ resolution: "1h" }, turnTimestamp + 3000);
    assert.equal(all.buckets.length, 3);
    assert.equal(all.summary.totalTokens, (2000 + 500) + (500 + 100) + (300 + 50));
    assert.equal(all.summary.activeTokens, 2500);
    assert.equal(all.summary.idleTokens, 600 + 350);
    assert.equal(all.summary.totalTurns, 3);
    assert.equal(all.summary.activeTurns, 1);
    assert.equal(all.summary.idleTurns, 2);
    assert.equal(all.summary.activeCostUsd, 0.01);
    assert.equal(all.summary.idleCostUsd, 0.003);

    // Filter by repo
    const paseoOnly = store.query({ resolution: "1h", repo: "xpufx-org/paseo" }, turnTimestamp + 3000);
    assert.equal(paseoOnly.buckets.length, 2);
    assert.equal(paseoOnly.summary.totalTurns, 2);

    // Filter by role
    const orchOnly = store.query({ resolution: "1h", role: "orchestrator" }, turnTimestamp + 3000);
    assert.equal(orchOnly.buckets.length, 1);
    assert.equal(orchOnly.buckets[0]?.agentId, "orch-1");

    // Filter by idle maintenance
    const idleOnly = store.query({ resolution: "1h", isIdleMaintenance: true }, turnTimestamp + 3000);
    assert.equal(idleOnly.buckets.length, 2);
    assert.equal(idleOnly.summary.totalTokens, 950);

    const activeOnly = store.query({ resolution: "1h", isIdleMaintenance: false }, turnTimestamp + 3000);
    assert.equal(activeOnly.buckets.length, 1);
    assert.equal(activeOnly.summary.totalTokens, 2500);
  });

  test("rollover eviction prunes slots past retention period and caps max slots", async () => {
    const store = new TokenUsageStore(testFile);
    const start = Date.parse("2026-10-01T00:00:00.000Z");

    // Simulate 400 slots of 5m (more than 288 max slots / 24h retention)
    for (let i = 0; i < 400; i++) {
      const turnTime = start + i * (5 * 60 * 1000);
      await store.recordTurn({
        timestamp: turnTime,
        repo: "xpufx-org/paseo",
        agentId: "agent-1",
        role: "worker",
        promptTokens: 100,
        completionTokens: 50,
      });
    }

    // 5m slot count must never exceed 288 slots!
    assert.ok(store.getSlotCount("5m") <= 288);

    // And slots older than latest time - 24h must be evicted
    const latestTime = start + 399 * (5 * 60 * 1000);
    const query = store.query({ resolution: "5m" }, latestTime);
    assert.ok(query.buckets.length <= 288);
    const oldestSlot = Date.parse(query.buckets[0]!.slotStart);
    assert.ok(oldestSlot >= latestTime - 24 * 60 * 60 * 1000);
  });

  test("bounded footprint guarantee: 5,000 turns over 60 simulated days maintain bounded file size", async () => {
    const store = new TokenUsageStore(testFile);
    const start = Date.parse("2026-08-01T00:00:00.000Z");

    // Emit 5,000 turns across 60 days
    // That's about 1 turn every 17 minutes across multiple agents
    for (let i = 0; i < 5000; i++) {
      const turnTime = start + i * (17 * 60 * 1000);
      const isIdle = i % 3 === 0;
      await store.recordTurn({
        timestamp: turnTime,
        repo: i % 2 === 0 ? "xpufx-org/paseo" : "xpufx-org/platform",
        agentId: `agent-${i % 5}`,
        role: isIdle ? "orchestrator" : "worker",
        isIdleMaintenance: isIdle,
        promptTokens: 200 + (i % 50),
        completionTokens: 50 + (i % 20),
        cachedTokens: 100,
        reasoningTokens: 10,
        costUsd: 0.001,
        durationMs: 1500,
      });
    }

    // Check bounded slots:
    assert.ok(store.getSlotCount("5m") <= 288, `5m slots (${store.getSlotCount("5m")}) must be <= 288`);
    assert.ok(store.getSlotCount("1h") <= 168, `1h slots (${store.getSlotCount("1h")}) must be <= 168`);
    assert.ok(store.getSlotCount("1d") <= 30, `1d slots (${store.getSlotCount("1d")}) must be <= 30`);

    // Verify file size on disk is strictly bounded
    const stats = await fs.stat(testFile);
    assert.ok(stats.size > 0, "file must not be empty");
    assert.ok(
      stats.size < 500 * 1024,
      `file size ${stats.size} bytes must remain strictly bounded (< 500 KB) after 5,000 turns`,
    );

    // Verify state reload from disk produces exact same slot counts and query results
    const loadedStore = new TokenUsageStore(testFile);
    await loadedStore.load();
    assert.equal(loadedStore.getSlotCount("5m"), store.getSlotCount("5m"));
    assert.equal(loadedStore.getSlotCount("1h"), store.getSlotCount("1h"));
    assert.equal(loadedStore.getSlotCount("1d"), store.getSlotCount("1d"));
  });

  test("classifyTurnIdleMaintenance accurately identifies maintenance turns", () => {
    // 1. Explicit flags
    assert.equal(classifyTurnIdleMaintenance({ isIdleMaintenance: true }), true);
    assert.equal(classifyTurnIdleMaintenance({ isIdleMaintenance: false }), false);
    assert.equal(classifyTurnIdleMaintenance({ agent: { isIdleMaintenance: true } }), true);
    assert.equal(classifyTurnIdleMaintenance({ turn: { isIdleMaintenance: true } }), true);

    // 2. Categories
    assert.equal(classifyTurnIdleMaintenance({ category: "maintenance" }), true);
    assert.equal(classifyTurnIdleMaintenance({ kind: "sweep" }), true);
    assert.equal(classifyTurnIdleMaintenance({ kind: "health" }), true);

    // 3. Prompt text heuristics
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Triggering fleet_board_sweep across all repos" }), true);
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Periodic board-sweep evaluation" }), true);
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Running ping check on active agents" }), true);
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Orchestrator registration notification for xpufx-org/paseo" }), true);
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Agent age rotation: replacing stale worker" }), true);

    // 4. Attachments
    assert.equal(
      classifyTurnIdleMaintenance({
        attachments: [{ text: "Stand-down notice delivered to worker" }],
      }),
      true,
    );

    // 5. Active turns (coding, reviewing, executing)
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Implement issue #1538 in plugins/uppidi-fleet" }), false);
    assert.equal(classifyTurnIdleMaintenance({ prompt: "Review pull request #42 for code quality" }), false);
    assert.equal(classifyTurnIdleMaintenance({}), false);
  });

  test("recordTurnTokenUsage and handleUppidiTokenUsageQuery helpers work with default context", async () => {
    const timestamp = Date.parse("2026-11-11T16:00:00.000Z");

    await recordTurnTokenUsage({
      timestamp,
      repo: "xpufx-org/paseo",
      agentId: "worker-xyz",
      role: "worker",
      isIdleMaintenance: false,
      promptTokens: 1500,
      completionTokens: 300,
      cachedTokens: 200,
      costUsd: 0.008,
      durationMs: 4000,
    });

    const result = await handleUppidiTokenUsageQuery({
      resolution: "1h",
      repo: "xpufx-org/paseo",
    });

    assert.equal(result.ok, true);
    assert.equal(result.resolution, "1h");
    assert.equal(result.buckets.length, 1);
    assert.equal(result.buckets[0]?.agentId, "worker-xyz");
    assert.equal(result.summary.totalTokens, 1800);
    assert.equal(result.summary.activeTokens, 1800);
    assert.equal(result.summary.idleTokens, 0);
  });
});
