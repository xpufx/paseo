import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type {
  TokenBucketResolution,
  TokenBucketSummary,
  TokenUsageTotals,
  TokenUsageQueryInput,
  TokenUsageQueryOutput,
} from "../shared/contracts.js";

export const RESOLUTION_SPECS = {
  "5m": {
    durationMs: 5 * 60 * 1000,
    slotCount: 288, // 24 hours (288 slots)
    retentionMs: 24 * 60 * 60 * 1000,
  },
  "1h": {
    durationMs: 60 * 60 * 1000,
    slotCount: 168, // 7 days (168 slots)
    retentionMs: 7 * 24 * 60 * 60 * 1000,
  },
  "1d": {
    durationMs: 24 * 60 * 60 * 1000,
    slotCount: 30, // 30 days (30 slots)
    retentionMs: 30 * 24 * 60 * 60 * 1000,
  },
} as const;

export interface RawDimensionalBucket {
  repo: string | null;
  agentId: string;
  role: string | null;
  isIdleMaintenance: boolean;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  turnCount: number;
  durationMs: number;
}

export interface SerializedSlot {
  slotStart: number;
  buckets: RawDimensionalBucket[];
}

export interface SerializedStoreData {
  version: 1;
  updatedAt: string;
  resolutions: {
    "5m": SerializedSlot[];
    "1h": SerializedSlot[];
    "1d": SerializedSlot[];
  };
}

export interface TurnTokenUsageInput {
  timestamp?: number | string;
  repo?: string | null;
  agentId: string;
  role?: string | null;
  isIdleMaintenance?: boolean;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  durationMs?: number;
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function buildDimKey(repo: string | null, agentId: string, role: string | null, isIdleMaintenance: boolean): string {
  return `${repo ?? ""}::${agentId}::${role ?? ""}::${isIdleMaintenance ? "1" : "0"}`;
}

export class TokenUsageStore {
  readonly filePath: string;
  private readonly resolutions: Record<TokenBucketResolution, Map<number, Map<string, RawDimensionalBucket>>> = {
    "5m": new Map(),
    "1h": new Map(),
    "1d": new Map(),
  };
  private loaded = false;
  private savePromise: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as SerializedStoreData;
      if (parsed && parsed.resolutions) {
        for (const res of ["5m", "1h", "1d"] as const) {
          const slotList = parsed.resolutions[res];
          if (Array.isArray(slotList)) {
            const resMap = this.resolutions[res];
            for (const slot of slotList) {
              if (typeof slot?.slotStart === "number" && Array.isArray(slot.buckets)) {
                const bMap = new Map<string, RawDimensionalBucket>();
                for (const b of slot.buckets) {
                  if (b && typeof b.agentId === "string") {
                    const key = buildDimKey(b.repo ?? null, b.agentId, b.role ?? null, Boolean(b.isIdleMaintenance));
                    bMap.set(key, {
                      repo: b.repo ?? null,
                      agentId: b.agentId,
                      role: b.role ?? null,
                      isIdleMaintenance: Boolean(b.isIdleMaintenance),
                      promptTokens: Number(b.promptTokens) || 0,
                      completionTokens: Number(b.completionTokens) || 0,
                      cachedTokens: Number(b.cachedTokens) || 0,
                      reasoningTokens: Number(b.reasoningTokens) || 0,
                      totalTokens: Number(b.totalTokens) || 0,
                      costUsd: round4(Number(b.costUsd) || 0),
                      turnCount: Number(b.turnCount) || 0,
                      durationMs: Number(b.durationMs) || 0,
                    });
                  }
                }
                resMap.set(slot.slotStart, bMap);
              }
            }
          }
        }
      }
    } catch (err: any) {
      if (err?.code !== "ENOENT") {
        // Log but do not crash on parse error
        console.warn(`[TokenUsageStore] Failed to read ${this.filePath}:`, err);
      }
    }
  }

  async save(): Promise<void> {
    // Chain writes sequentially
    this.savePromise = this.savePromise.then(async () => {
      try {
        const dir = path.dirname(this.filePath);
        await fs.mkdir(dir, { recursive: true });

        const serializedData: SerializedStoreData = {
          version: 1,
          updatedAt: new Date().toISOString(),
          resolutions: {
            "5m": this.serializeResolution("5m"),
            "1h": this.serializeResolution("1h"),
            "1d": this.serializeResolution("1d"),
          },
        };

        const json = JSON.stringify(serializedData);
        const tempPath = `${this.filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        await fs.writeFile(tempPath, json, "utf8");
        await fs.rename(tempPath, this.filePath);
      } catch (err) {
        console.warn(`[TokenUsageStore] Failed to save store to ${this.filePath}:`, err);
      }
    });

    await this.savePromise;
  }

  private serializeResolution(res: TokenBucketResolution): SerializedSlot[] {
    const resMap = this.resolutions[res];
    const sortedStarts = [...resMap.keys()].sort((a, b) => a - b);
    const slots: SerializedSlot[] = [];

    for (const slotStart of sortedStarts) {
      const bMap = resMap.get(slotStart);
      if (bMap && bMap.size > 0) {
        slots.push({
          slotStart,
          buckets: [...bMap.values()],
        });
      }
    }

    return slots;
  }

  async recordTurn(input: TurnTokenUsageInput): Promise<void> {
    await this.load();

    const turnTime =
      typeof input.timestamp === "number"
        ? input.timestamp
        : input.timestamp
          ? Date.parse(input.timestamp)
          : Date.now();
    const now = Number.isFinite(turnTime) ? turnTime : Date.now();

    const repo = input.repo ?? null;
    const agentId = input.agentId;
    const role = input.role ?? null;
    const isIdle = Boolean(input.isIdleMaintenance);

    const promptTokens = Math.max(0, Math.round(input.promptTokens || 0));
    const completionTokens = Math.max(0, Math.round(input.completionTokens || 0));
    const cachedTokens = Math.max(0, Math.round(input.cachedTokens || 0));
    const reasoningTokens = Math.max(0, Math.round(input.reasoningTokens || 0));
    const totalTokens = Math.max(
      0,
      Math.round(input.totalTokens ?? promptTokens + completionTokens + reasoningTokens),
    );
    const costUsd = Math.max(0, input.costUsd || 0);
    const durationMs = Math.max(0, Math.round(input.durationMs || 0));

    const dimKey = buildDimKey(repo, agentId, role, isIdle);

    for (const res of ["5m", "1h", "1d"] as const) {
      const spec = RESOLUTION_SPECS[res];
      const slotStart = Math.floor(now / spec.durationMs) * spec.durationMs;

      // If turn is older than maximum retention, skip adding to this resolution
      if (now - slotStart > spec.retentionMs) {
        continue;
      }

      const resMap = this.resolutions[res];
      let slot = resMap.get(slotStart);
      if (!slot) {
        slot = new Map();
        resMap.set(slotStart, slot);
      }

      let bucket = slot.get(dimKey);
      if (!bucket) {
        bucket = {
          repo,
          agentId,
          role,
          isIdleMaintenance: isIdle,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          turnCount: 0,
          durationMs: 0,
        };
        slot.set(dimKey, bucket);
      }

      bucket.promptTokens += promptTokens;
      bucket.completionTokens += completionTokens;
      bucket.cachedTokens += cachedTokens;
      bucket.reasoningTokens += reasoningTokens;
      bucket.totalTokens += totalTokens;
      bucket.costUsd = round4(bucket.costUsd + costUsd);
      bucket.turnCount += 1;
      bucket.durationMs += durationMs;

      // Rollover / eviction for this resolution
      this.evictExpiredSlots(res, now);
    }

    await this.save();
  }

  evictExpiredSlots(res: TokenBucketResolution, relativeToMs = Date.now()): void {
    const spec = RESOLUTION_SPECS[res];
    const resMap = this.resolutions[res];
    const cutoff = relativeToMs - spec.retentionMs;

    for (const slotStart of resMap.keys()) {
      if (slotStart < cutoff) {
        resMap.delete(slotStart);
      }
    }

    // Strictly enforce bounded capacity (slotCount)
    if (resMap.size > spec.slotCount) {
      const sortedKeys = [...resMap.keys()].sort((a, b) => a - b);
      const excess = resMap.size - spec.slotCount;
      for (let i = 0; i < excess; i++) {
        resMap.delete(sortedKeys[i]!);
      }
    }
  }

  query(input: TokenUsageQueryInput, now = Date.now()): TokenUsageQueryOutput {
    const resolution = input.resolution ?? "1h";
    const spec = RESOLUTION_SPECS[resolution];
    const resMap = this.resolutions[resolution];

    let minTime = input.since;
    let maxTime = input.until;

    if (input.window) {
      const windowMs =
        input.window === "24h"
          ? 24 * 60 * 60 * 1000
          : input.window === "7d"
            ? 7 * 24 * 60 * 60 * 1000
            : input.window === "30d"
              ? 30 * 24 * 60 * 60 * 1000
              : undefined;
      if (windowMs !== undefined) {
        minTime = Math.max(minTime ?? 0, now - windowMs);
      }
    }

    const matchingBuckets: TokenBucketSummary[] = [];
    const totals: TokenUsageTotals = {
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalCachedTokens: 0,
      totalReasoningTokens: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      totalTurns: 0,
      totalDurationMs: 0,
      idlePromptTokens: 0,
      idleCompletionTokens: 0,
      idleCachedTokens: 0,
      idleReasoningTokens: 0,
      idleTokens: 0,
      idleCostUsd: 0,
      idleTurns: 0,
      idleDurationMs: 0,
      activePromptTokens: 0,
      activeCompletionTokens: 0,
      activeCachedTokens: 0,
      activeReasoningTokens: 0,
      activeTokens: 0,
      activeCostUsd: 0,
      activeTurns: 0,
      activeDurationMs: 0,
    };

    let matchingSlotsCount = 0;
    const sortedStarts = [...resMap.keys()].sort((a, b) => a - b);

    for (const slotStart of sortedStarts) {
      if (minTime !== undefined && slotStart + spec.durationMs <= minTime) {
        continue;
      }
      if (maxTime !== undefined && slotStart > maxTime) {
        continue;
      }

      const bMap = resMap.get(slotStart);
      if (!bMap || bMap.size === 0) continue;

      let slotHadMatch = false;

      for (const bucket of bMap.values()) {
        if (input.repo && (bucket.repo ?? "").toLowerCase() !== input.repo.toLowerCase()) {
          continue;
        }
        if (input.agentId && bucket.agentId !== input.agentId) {
          continue;
        }
        if (input.role && (bucket.role ?? "").toLowerCase() !== input.role.toLowerCase()) {
          continue;
        }
        if (input.isIdleMaintenance !== undefined && bucket.isIdleMaintenance !== input.isIdleMaintenance) {
          continue;
        }

        slotHadMatch = true;

        matchingBuckets.push({
          slotStart: new Date(slotStart).toISOString(),
          slotDurationMs: spec.durationMs,
          resolution,
          repo: bucket.repo,
          agentId: bucket.agentId,
          role: bucket.role,
          isIdleMaintenance: bucket.isIdleMaintenance,
          promptTokens: bucket.promptTokens,
          completionTokens: bucket.completionTokens,
          cachedTokens: bucket.cachedTokens,
          reasoningTokens: bucket.reasoningTokens,
          totalTokens: bucket.totalTokens,
          costUsd: bucket.costUsd,
          turnCount: bucket.turnCount,
          durationMs: bucket.durationMs,
        });

        totals.totalPromptTokens += bucket.promptTokens;
        totals.totalCompletionTokens += bucket.completionTokens;
        totals.totalCachedTokens += bucket.cachedTokens;
        totals.totalReasoningTokens += bucket.reasoningTokens;
        totals.totalTokens += bucket.totalTokens;
        totals.totalCostUsd += bucket.costUsd;
        totals.totalTurns += bucket.turnCount;
        totals.totalDurationMs += bucket.durationMs;

        if (bucket.isIdleMaintenance) {
          totals.idlePromptTokens += bucket.promptTokens;
          totals.idleCompletionTokens += bucket.completionTokens;
          totals.idleCachedTokens += bucket.cachedTokens;
          totals.idleReasoningTokens += bucket.reasoningTokens;
          totals.idleTokens += bucket.totalTokens;
          totals.idleCostUsd += bucket.costUsd;
          totals.idleTurns += bucket.turnCount;
          totals.idleDurationMs += bucket.durationMs;
        } else {
          totals.activePromptTokens += bucket.promptTokens;
          totals.activeCompletionTokens += bucket.completionTokens;
          totals.activeCachedTokens += bucket.cachedTokens;
          totals.activeReasoningTokens += bucket.reasoningTokens;
          totals.activeTokens += bucket.totalTokens;
          totals.activeCostUsd += bucket.costUsd;
          totals.activeTurns += bucket.turnCount;
          totals.activeDurationMs += bucket.durationMs;
        }
      }

      if (slotHadMatch) {
        matchingSlotsCount++;
      }
    }

    totals.totalCostUsd = round4(totals.totalCostUsd);
    totals.idleCostUsd = round4(totals.idleCostUsd);
    totals.activeCostUsd = round4(totals.activeCostUsd);

    return {
      ok: true,
      resolution,
      buckets: matchingBuckets,
      summary: totals,
      slotsCount: matchingSlotsCount,
      updatedAt: new Date(now).toISOString(),
    };
  }

  getSlotCount(res: TokenBucketResolution): number {
    return this.resolutions[res].size;
  }

  clear(): void {
    for (const res of ["5m", "1h", "1d"] as const) {
      this.resolutions[res].clear();
    }
  }
}

let tokenUsageStorePathOverride: string | null = null;

export function setTokenUsageStorePathForTest(filePath: string | null): void {
  tokenUsageStorePathOverride = filePath;
}

export function defaultTokenUsageStorePath(context?: any): string {
  const override = process.env.UPPIDI_FLEET_TOKEN_USAGE_FILE?.trim();
  if (override) return override;

  if (typeof context === "string" && context.trim()) {
    const trimmed = context.trim();
    if (trimmed.endsWith(".jsonl")) {
      return path.join(path.dirname(trimmed), "token-usage-rrd.json");
    }
    return trimmed.endsWith(".json") ? trimmed : path.join(trimmed, "token-usage-rrd.json");
  }

  if (context && typeof context === "object") {
    const storage = context.storage;
    if (typeof storage === "string" && storage.trim()) {
      const s = storage.trim();
      if (s.endsWith(".jsonl")) {
        return path.join(path.dirname(s), "token-usage-rrd.json");
      }
      return s.endsWith(".json") ? s : path.join(s, "token-usage-rrd.json");
    }
    if (storage && typeof storage === "object") {
      if (typeof storage.path === "string" && storage.path.trim()) {
        const p = storage.path.trim();
        if (p.endsWith(".jsonl")) {
          return path.join(path.dirname(p), "token-usage-rrd.json");
        }
        return p.endsWith(".json") ? p : path.join(p, "token-usage-rrd.json");
      }
      if (typeof storage.path === "function") {
        try {
          const res = storage.path("token-usage-rrd.json");
          if (typeof res === "string" && res.trim()) {
            return res.trim();
          }
        } catch {
          // Fall through
        }
      }
      if (typeof storage.dir === "string" && storage.dir.trim()) {
        return path.join(storage.dir.trim(), "token-usage-rrd.json");
      }
    }
  }

  const pluginData = process.env.PASEO_PLUGIN_DATA?.trim();
  if (pluginData) {
    if (pluginData.endsWith("uppidi-fleet") || pluginData.endsWith("uppidi-fleet/")) {
      return path.join(pluginData, "token-usage-rrd.json");
    }
    if (pluginData.endsWith("xpufx") || pluginData.endsWith("xpufx/")) {
      return path.join(pluginData, "uppidi-fleet", "token-usage-rrd.json");
    }
    return path.join(pluginData, "xpufx", "uppidi-fleet", "token-usage-rrd.json");
  }

  const home = process.env.HOME ?? os.homedir();
  const custom = (process.env.PASEO_HOME || "").trim();
  const root = custom || path.join(home, ".paseo");
  return path.join(root, "plugin-data", "xpufx", "uppidi-fleet", "token-usage-rrd.json");
}

export function getTokenUsageStorePath(context?: any): string {
  return tokenUsageStorePathOverride ?? defaultTokenUsageStorePath(context);
}

const storeInstances = new Map<string, TokenUsageStore>();

export async function getTokenUsageStore(context?: any): Promise<TokenUsageStore> {
  const filePath = getTokenUsageStorePath(context);
  let store = storeInstances.get(filePath);
  if (!store) {
    store = new TokenUsageStore(filePath);
    await store.load();
    storeInstances.set(filePath, store);
  }
  return store;
}

export function clearTokenUsageStoresForTest(): void {
  storeInstances.clear();
}

/**
 * Appends token metrics from a single turn into the fixed-capacity multi-resolution sliding window store.
 */
export async function recordTurnTokenUsage(
  input: TurnTokenUsageInput,
  context?: any,
): Promise<void> {
  const store = await getTokenUsageStore(context);
  await store.recordTurn(input);
}

/**
 * RPC Handler: uppidi-fleet.token-usage-query
 */
export async function handleUppidiTokenUsageQuery(
  input: TokenUsageQueryInput,
  context?: any,
): Promise<TokenUsageQueryOutput> {
  const store = await getTokenUsageStore(context);
  return store.query(input);
}

/**
 * Deterministically classifies a turn event/record as idle maintenance vs. active task dispatch.
 */
export function classifyTurnIdleMaintenance(event: any, record?: any): boolean {
  if (event?.isIdleMaintenance !== undefined) {
    return Boolean(event.isIdleMaintenance);
  }
  if (record?.isIdleMaintenance !== undefined) {
    return Boolean(record.isIdleMaintenance);
  }
  if (event?.agent?.isIdleMaintenance !== undefined) {
    return Boolean(event.agent.isIdleMaintenance);
  }
  if (event?.turn?.isIdleMaintenance !== undefined) {
    return Boolean(event.turn.isIdleMaintenance);
  }
  if (event?.metadata?.isIdleMaintenance !== undefined) {
    return Boolean(event.metadata.isIdleMaintenance);
  }

  const category = (
    event?.category ||
    event?.kind ||
    event?.turn?.category ||
    event?.turn?.kind ||
    ""
  )
    .toString()
    .toLowerCase();
  if (
    category === "maintenance" ||
    category === "idle" ||
    category === "sweep" ||
    category === "health"
  ) {
    return true;
  }

  const textSources: string[] = [];
  if (typeof event?.prompt === "string") textSources.push(event.prompt);
  if (typeof event?.turn?.prompt === "string") textSources.push(event.turn.prompt);
  if (typeof event?.input === "string") textSources.push(event.input);
  if (typeof event?.reason === "string") textSources.push(event.reason);
  if (typeof event?.trigger === "string") textSources.push(event.trigger);
  if (Array.isArray(event?.attachments)) {
    for (const a of event.attachments) {
      if (typeof a?.text === "string") textSources.push(a.text);
      if (typeof a?.body === "string") textSources.push(a.body);
    }
  }

  const combined = textSources.join(" ").toLowerCase();
  if (
    /\b(sweep|sweeps|board[-_]sweep|fleet[-_]board[-_]sweep|ping|pings|health[-_]check|heartbeat|registration|orchestrator registration|age rotation|rotation|stand[-_]down|idle[-_]maintenance)\b/i.test(
      combined,
    )
  ) {
    return true;
  }

  return false;
}
