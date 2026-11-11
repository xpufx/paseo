import { z } from "zod";
import { defineContract, defineSettingsContract } from "paseo-plugin-helper/shared";
import { DEFAULT_FORGEJO_HOST } from "./repo-identity.js";

// ──────────────────────────────────────────────────────────────────────────
// Unified fleet control model (#1034)
// ──────────────────────────────────────────────────────────────────────────

/** Canonical fleet lifecycle modes (§4.1). `HOLD` is accepted as a request alias for `HALT` (§4.3). */
export const FleetModeSchema = z.enum(["RUN", "DRAIN", "HALT", "STOP"]);
export type FleetMode = z.infer<typeof FleetModeSchema>;

/** Accepts `HOLD` and coerces it to `HALT` per §4.3. */
export function coerceFleetMode(input: string): FleetMode {
  const upper = input.toUpperCase();
  if (upper === "HOLD") return "HALT";
  const parsed = FleetModeSchema.safeParse(upper);
  if (parsed.success) return parsed.data;
  // Fall back to RUN on unknown input rather than throwing
  return "RUN";
}

/** Six event classes that gate delivery per mode (§5.1 / §5.2). */
export const EventClassSchema = z.enum([
  "sos",
  "administrative",
  "health",
  "attention",
  "work",
  "noise",
]);
export type EventClass = z.infer<typeof EventClassSchema>;

/** Per-class delivery action used in event-class policy overrides. */
export const EventClassActionSchema = z.enum([
  "deliver",
  "hold",
  "detect",
  "drop",
]);
export type EventClassAction = z.infer<typeof EventClassActionSchema>;

/** Default event-class policy for each fleet mode (§5.2). */
export const defaultEventClassPolicyByMode: Record<FleetMode, Partial<Record<EventClass, EventClassAction>>> = {
  RUN: {
    sos: "deliver",
    administrative: "deliver",
    attention: "deliver",
    health: "detect",
    work: "deliver",
    noise: "drop",
  },
  DRAIN: {
    sos: "deliver",
    administrative: "deliver",
    attention: "deliver",
    health: "detect",
    work: "hold",
    noise: "drop",
  },
  HALT: {
    sos: "deliver",
    administrative: "deliver",
    attention: "deliver",
    health: "detect",
    work: "hold",
    noise: "drop",
  },
  STOP: {
    sos: "deliver",
    administrative: "deliver",
    attention: "deliver",
    health: "drop",
    work: "hold",
    noise: "drop",
  },
};

// Dual-read: canonical numberless spellings (platform#247) plus the legacy
// numeric ones during the migration.
export const AttentionLabelSchema = z.enum([
  "attention/orchestrator",
  "attention/agent",
  "attention/user",
  "attention/0-orchestrator",
  "attention/1-agent",
  "attention/2-user",
]);
export type AttentionLabel = z.infer<typeof AttentionLabelSchema>;

export const StateLabelSchema = z.enum([
  "state/triage",
  "state/wip",
  "state/review",
  "state/verify",
  "state/done",
  "state/0-triage",
  "state/1-wip",
  "state/2-review",
  "state/3-verify",
  "state/4-done",
]);
export type StateLabel = z.infer<typeof StateLabelSchema>;

export const UppidiIssueSchema = z.object({
  number: z.number(),
  title: z.string(),
  state: z.string(),
  repo: z.string(),
  status: z.enum(["Backlog", "In progress", "Review", "Done"]),
  attention: AttentionLabelSchema.default("attention/agent"),
  branch: z.string().optional(),
  comments: z.number().default(0),
  labels: z.array(z.string()).default([]),
  url: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type UppidiIssue = z.infer<typeof UppidiIssueSchema>;

export const UppidiIssuesInputSchema = z.object({
  directory: z.string().optional(),
  repo: z.string().optional(),
  state: z.enum(["open", "closed", "all"]).default("open"),
});
export type UppidiIssuesInput = z.infer<typeof UppidiIssuesInputSchema>;

export const UppidiIssuesOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string().nullable().default(null),
  issues: z.array(UppidiIssueSchema).default([]),
  openCount: z.number().default(0),
  inFlightCount: z.number().default(0),
  reviewCount: z.number().default(0),
  needsYouCount: z.number().default(0),
  error: z.string().optional(),
});
export type UppidiIssuesOutput = z.infer<typeof UppidiIssuesOutputSchema>;

export const uppidiIssuesContract = defineContract({
  name: "uppidi-fleet.issues",
  description: "Get repository issues parsed for the single-surface Uppidi dashboard",
  input: UppidiIssuesInputSchema,
  output: UppidiIssuesOutputSchema,
});

export const KanbanColumnIdSchema = z.enum(["backlog", "in_progress", "review", "done"]);
export type KanbanColumnId = z.infer<typeof KanbanColumnIdSchema>;

export const UppidiTransitionIssueInputSchema = z.object({
  repo: z.string().default("xpufx-org/paseo"),
  number: z.number(),
  targetState: KanbanColumnIdSchema,
  targetLabel: z.string().optional(),
});
export type UppidiTransitionIssueInput = z.infer<typeof UppidiTransitionIssueInputSchema>;

export const UppidiTransitionIssueOutputSchema = z.object({
  ok: z.boolean(),
  number: z.number().optional(),
  targetState: KanbanColumnIdSchema.optional(),
  appliedLabel: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiTransitionIssueOutput = z.infer<typeof UppidiTransitionIssueOutputSchema>;

export const uppidiTransitionIssueContract = defineContract({
  name: "uppidi-fleet.transition-issue",
  description: "Transition a Forgejo issue between Kanban states",
  input: UppidiTransitionIssueInputSchema,
  output: UppidiTransitionIssueOutputSchema,
});

export const HookQueueMessageSchema = z.object({
  id: z.string(),
  ts: z.number().nullable().optional(),
  preview: z.string(),
});
export type HookQueueMessage = z.infer<typeof HookQueueMessageSchema>;

export const HookQueueItemSchema = z.object({
  key: z.string(),
  depth: z.number(),
  dropped: z.number().default(0),
  paused: z.boolean(),
  isBusy: z.boolean(),
  busyAttempts: z.number().default(0),
  orchestrator: z
    .object({
      agentId: z.string().nullable().optional(),
      updatedAt: z.string().optional(),
      by: z.string().optional(),
    })
    .nullable()
    .optional(),
  messages: z.array(HookQueueMessageSchema).default([]),
});
export type HookQueueItem = z.infer<typeof HookQueueItemSchema>;

export const HookStatusOutputSchema = z.object({
  ok: z.boolean(),
  service: z.string().optional(),
  version: z.number().optional(),
  uptime: z.number().optional(),
  frontDesk: z
    .object({
      version: z.number().optional(),
      agentId: z.string().nullable().optional(),
      updatedAt: z.string().optional(),
      by: z.string().optional(),
    })
    .nullable()
    .optional(),
  paused: z.array(z.string()).default([]),
  // Unified fleet control mode (#1034)
  mode: FleetModeSchema.default("RUN"),
  /** Per-class delivery overrides; absent entries fall back to the default for `mode`. */
  eventClassPolicy: z
    .record(z.string(), EventClassActionSchema)
    .refine(
      (obj) => {
        for (const key of Object.keys(obj)) {
          if (!EventClassSchema.safeParse(key).success) return false;
        }
        return true;
      },
      { message: "eventClassPolicy keys must be valid event classes" },
    )
    .optional(),
  // Canonical ALL HALT state (#994) and the teardown window that activates it.
  // The dashboard banner and RESUME guard read these off the status snapshot.
  // Derived alias — see §8.2: `halted` is true when `mode === "HALT"`.
  halted: z.boolean().default(false),
  teardownInProgress: z.boolean().default(false),
  totalQueued: z.number().default(0),
  repoCount: z.number().default(0),
  // Cross-plugin presence, resolved per call from the daemon (never file
  // probes). Absence of the daemon surface resolves to false.
  capabilities: z
    .object({
      xCommsInstalled: z.boolean().default(false),
    })
    .default({ xCommsInstalled: false }),
  error: z.string().optional(),
});
export type HookStatusOutput = z.infer<typeof HookStatusOutputSchema>;

export const uppidiHookStatusContract = defineContract({
  name: "uppidi-fleet.hook-status",
  description: "Get running forgejo-hook status, active frontdesk, and queued totals",
  input: z.object({ hookUrl: z.string().optional() }),
  output: HookStatusOutputSchema,
});

/**
 * Resolved-in-process hook router discovery (#545). Unlike `hook-status`, this
 * is answered from the live `HookRouter` singleton only — no settings/config
 * file reads — so agents never parse writable state to find the daemon.
 */
export const HookInfoOutputSchema = z.object({
  ok: z.boolean(),
  running: z.boolean().default(false),
  hookHost: z.string().nullable().default(null),
  hookPort: z.number().nullable().default(null),
  url: z.string().nullable().default(null),
  isListening: z.boolean().default(false),
  frontDeskAgentId: z.string().nullable().default(null),
  registeredRepoKeys: z.array(z.string()).default([]),
  registeredRepoCount: z.number().default(0),
  uptime: z.number().default(0),
  error: z.string().optional(),
});
export type HookInfoOutput = z.infer<typeof HookInfoOutputSchema>;

export const uppidiHookInfoContract = defineContract({
  name: "uppidi-fleet.hook.info",
  description: "Resolve the live hook router endpoint and registered front desk in-process",
  input: z.object({}),
  output: HookInfoOutputSchema,
});

export const HookQueuesOutputSchema = z.object({
  ok: z.boolean(),
  service: z.string().optional(),
  uptime: z.number().optional(),
  paused: z.array(z.string()).default([]),
  queues: z.array(HookQueueItemSchema).default([]),
  error: z.string().optional(),
});
export type HookQueuesOutput = z.infer<typeof HookQueuesOutputSchema>;

export const uppidiHookQueuesContract = defineContract({
  name: "uppidi-fleet.hook-queues",
  description: "Get detailed queues per repository from forgejo-hook",
  input: z.object({ hookUrl: z.string().optional() }),
  output: HookQueuesOutputSchema,
});

export const HookQueueActionInputSchema = z.object({
  hookUrl: z.string().optional(),
  repo: z.string().optional(),
});
export type HookQueueActionInput = z.infer<typeof HookQueueActionInputSchema>;

export const HookQueueActionOutputSchema = z.object({
  ok: z.boolean(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type HookQueueActionOutput = z.infer<typeof HookQueueActionOutputSchema>;

export const uppidiHookPauseContract = defineContract({
  name: "uppidi-fleet.hook-pause",
  description: "Pause one or all repository queues",
  input: HookQueueActionInputSchema,
  output: HookQueueActionOutputSchema,
});

export const uppidiHookResumeContract = defineContract({
  name: "uppidi-fleet.hook-resume",
  description: "Resume one or all repository queues",
  input: HookQueueActionInputSchema,
  output: HookQueueActionOutputSchema,
});

export const uppidiHookDrainContract = defineContract({
  name: "uppidi-fleet.hook-drain",
  description: "Drain/discard queued messages for a repository",
  input: HookQueueActionInputSchema,
  output: HookQueueActionOutputSchema,
});

// Hook Service Management (Issue #368, Issue #427)
export const HookServiceStatusOutputSchema = z.object({
  ok: z.boolean(),
  active: z.boolean(),
  state: z.string(),
  description: z.string().optional(),
  pid: z.number().optional(),
  host: z.string().optional(),
  configuredHost: z.string().optional(),
  port: z.number().optional(),
  configuredPort: z.number().optional(),
  availableInterfaces: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type HookServiceStatusOutput = z.infer<typeof HookServiceStatusOutputSchema>;

export const uppidiHookServiceStatusContract = defineContract({
  name: "uppidi-fleet.hook-service-status",
  description: "Inspect bundled hook router service status",
  input: z.object({}),
  output: HookServiceStatusOutputSchema,
});

export const HookServiceConfigInputSchema = z.object({
  host: z.string().optional(),
  port: z.number().int().positive().optional(),
  restart: z.boolean().default(true),
});
export type HookServiceConfigInput = z.infer<typeof HookServiceConfigInputSchema>;

export const HookServiceConfigOutputSchema = z.object({
  ok: z.boolean(),
  configuredHost: z.string(),
  configuredPort: z.number(),
  activeHost: z.string(),
  activePort: z.number(),
  restarted: z.boolean(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type HookServiceConfigOutput = z.infer<typeof HookServiceConfigOutputSchema>;

export const uppidiHookConfigureContract = defineContract({
  name: "uppidi-fleet.hook-configure",
  description: "Configure host listen address and port for bundled hook service",
  input: HookServiceConfigInputSchema,
  output: HookServiceConfigOutputSchema,
});

export const HookServiceActionInputSchema = z.object({
  action: z.enum(["start", "stop", "restart", "reload"]),
});
export type HookServiceActionInput = z.infer<typeof HookServiceActionInputSchema>;

export const HookServiceActionOutputSchema = z.object({
  ok: z.boolean(),
  action: z.string(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type HookServiceActionOutput = z.infer<typeof HookServiceActionOutputSchema>;

export const uppidiHookServiceActionContract = defineContract({
  name: "uppidi-fleet.hook-service-action",
  description: "Start/Stop/Restart the bundled hook router service",
  input: HookServiceActionInputSchema,
  output: HookServiceActionOutputSchema,
});

// Hook Log Tail (Issue #365)
export const HookLogTailInputSchema = z.object({
  lines: z.number().int().positive().default(50),
});
export type HookLogTailInput = z.infer<typeof HookLogTailInputSchema>;

export const HookLogTailOutputSchema = z.object({
  ok: z.boolean(),
  lines: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type HookLogTailOutput = z.infer<typeof HookLogTailOutputSchema>;

export const uppidiHookLogTailContract = defineContract({
  name: "uppidi-fleet.hook-log-tail",
  description: "Tail log lines for bundled hook router",
  input: HookLogTailInputSchema,
  output: HookLogTailOutputSchema,
});

// Agents & Fleet Tree View (Issue #367, Issue #385)
//
// `coding-agent` is the canonical delegated-worker category (#1126). `worker`
// is retained as a legacy alias so older payloads, saved state and external
// callers keep validating; use `isCodingAgentCategory` to match either spelling.
export const CODING_AGENT_CATEGORY = "coding-agent" as const;
export const UppidiAgentCategorySchema = z.enum([
  "front-desk",
  "orchestrator",
  "coding-agent",
  "worker",
]);
export type UppidiAgentCategory = z.infer<typeof UppidiAgentCategorySchema>;

/**
 * True for the canonical `coding-agent` category or its legacy `worker` alias
 * (#1126). Accepts any casing/whitespace so label-derived values match too.
 */
export function isCodingAgentCategory(category?: string | null): boolean {
  const normalized = String(category ?? "").trim().toLowerCase();
  return normalized === CODING_AGENT_CATEGORY || normalized === "worker";
}

export const DeterministicAgentStateSchema = z.enum([
  "working",                // Running with attributed work: e.g. #385
  "running",                // Running general task without specific issue attribution
  "sleeping",               // Idle orchestrator/frontdesk inactive > 15 minutes
  "idle:waiting",           // Idle agent waiting for turn/prompt
  "idle:quota-exhausted",   // Idle due to model quota exhaustion cooldown
  "attention-required",     // Blocked awaiting operator input/decision (#534)
  "permission-prompt",      // Blocked on a pending tool/permission request (#534)
  "failed:quota-exhausted", // Failed/aborted due to usage/quota limit
  "failed:spawn",           // Failed during process or session spawn
  "failed:timeout",         // Execution or connection timeout
  "failed:error",           // General agent crash or unhandled error
  "unknown",                // Fallback when signals cannot resolve
]);
export type DeterministicAgentState = z.infer<typeof DeterministicAgentStateSchema>;

/**
 * Canonical subagent lifecycle contract (#537). A first-class, provider-agnostic
 * projection over the finer-grained `deterministicState`. This **extends** the
 * #534 blocked states rather than renaming them: `permission-prompt` and
 * `attention-required` both project to `waiting_for_input`, while the full
 * `deterministicState` keeps rendering in the fleet UI.
 */
export const AgentLifecycleStateSchema = z.enum([
  "running",
  "waiting_for_input",
  "idle",
  "errored",
  "completed",
]);
export type AgentLifecycleState = z.infer<typeof AgentLifecycleStateSchema>;

/** Projects a deterministic fleet state onto the canonical lifecycle contract. */
export function deriveLifecycleState(state: DeterministicAgentState): AgentLifecycleState {
  switch (state) {
    case "permission-prompt":
    case "attention-required":
      return "waiting_for_input";
    case "working":
    case "running":
      return "running";
    case "failed:quota-exhausted":
    case "failed:spawn":
    case "failed:timeout":
    case "failed:error":
      return "errored";
    case "idle:quota-exhausted":
    case "idle:waiting":
    case "sleeping":
      return "idle";
    case "unknown":
    default:
      return "idle";
  }
}

/** True when a lifecycle state means the agent is blocked awaiting clearance. */
export function isBlockedLifecycleState(state: AgentLifecycleState): boolean {
  return state === "waiting_for_input";
}

/**
 * Resolves the canonical lifecycle state from a payload, falling back to the
 * deterministic projection when `lifecycleState` was not populated (#537).
 */
export function resolveAgentLifecycleState(agent: {
  lifecycleState?: AgentLifecycleState | null;
  deterministicState?: DeterministicAgentState | null;
} | null | undefined): AgentLifecycleState {
  if (!agent) return "idle";
  if (agent.lifecycleState) return agent.lifecycleState;
  return deriveLifecycleState(agent.deterministicState ?? "unknown");
}

export interface DeterministicStateConfig {
  state: DeterministicAgentState;
  color: string;
  badgeVariant: "success" | "info" | "warning" | "danger" | "neutral";
  dotVariant: "success" | "info" | "warning" | "danger" | "neutral";
  stateIcon: string;
  categoryIcon: string;
  pulse: boolean;
  label: string;
}

export function getAgentCategoryIcon(category?: UppidiAgentCategory | string): string {
  switch (category) {
    case "front-desk":
      return "Inbox";
    case "orchestrator":
      return "Network";
    case "coding-agent":
    case "worker":
      return "Terminal";
    default:
      return "Bot";
  }
}

export function getDeterministicStateConfig(
  state: DeterministicAgentState,
  category?: UppidiAgentCategory | string
): DeterministicStateConfig {
  let color = "#6b7280"; // neutral/gray
  let badgeVariant: "success" | "info" | "warning" | "danger" | "neutral" = "neutral";
  let dotVariant: "success" | "info" | "warning" | "danger" | "neutral" = "neutral";
  let stateIcon = "HelpCircle";
  let pulse = false;
  let label = "Unknown";

  switch (state) {
    case "working":
      color = "#10b981"; // success/emerald
      badgeVariant = "success";
      dotVariant = "success";
      stateIcon = "Bot";
      pulse = true;
      label = "Working";
      break;
    case "running":
      color = "#3b82f6"; // info/blue
      badgeVariant = "info";
      dotVariant = "info";
      stateIcon = "Play";
      pulse = false;
      label = "Running";
      break;
    case "sleeping":
      color = "#a855f7"; // neutral/muted/purple
      badgeVariant = "neutral";
      dotVariant = "neutral";
      stateIcon = "Moon";
      pulse = false;
      label = "Sleeping";
      break;
    case "idle:waiting":
      color = "#9ca3af"; // neutral/gray
      badgeVariant = "neutral";
      dotVariant = "neutral";
      stateIcon = "Clock";
      pulse = false;
      label = "Waiting";
      break;
    case "idle:quota-exhausted":
      color = "#f59e0b"; // warning/amber
      badgeVariant = "warning";
      dotVariant = "warning";
      stateIcon = "Hourglass";
      pulse = false;
      label = "Quota Cooldown";
      break;
    case "permission-prompt":
      color = "#f59e0b"; // warning/amber
      badgeVariant = "warning";
      dotVariant = "warning";
      stateIcon = "ShieldAlert";
      pulse = true;
      label = "Permission Needed";
      break;
    case "attention-required":
      color = "#f59e0b"; // warning/amber
      badgeVariant = "warning";
      dotVariant = "warning";
      stateIcon = "BellRing";
      pulse = true;
      label = "Awaiting Input";
      break;
    case "failed:quota-exhausted":
      color = "#f97316"; // warning/orange
      badgeVariant = "warning";
      dotVariant = "warning";
      stateIcon = "AlertTriangle";
      pulse = false;
      label = "Quota Exhausted";
      break;
    case "failed:spawn":
    case "failed:timeout":
    case "failed:error":
      color = "#ef4444"; // danger/error/red
      badgeVariant = "danger";
      dotVariant = "danger";
      stateIcon = "AlertOctagon";
      pulse = false;
      label = "Failed";
      break;
    case "unknown":
    default:
      color = "#6b7280"; // neutral/gray
      badgeVariant = "neutral";
      dotVariant = "neutral";
      stateIcon = "HelpCircle";
      pulse = false;
      label = "Unknown";
      break;
  }

  return {
    state,
    color,
    badgeVariant,
    dotVariant,
    stateIcon,
    categoryIcon: getAgentCategoryIcon(category),
    pulse,
    label,
  };
}

export const UppidiAgentWorkSchema = z.object({
  repo: z.string().optional(),
  issue: z.number().optional(),
  slug: z.string().optional(),
  branch: z.string().optional(),
});
export type UppidiAgentWork = z.infer<typeof UppidiAgentWorkSchema>;

export const UppidiAgentUsageSchema = z.object({
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  cachedInputTokens: z.number().optional(),
  totalCostUsd: z.number().optional(),
});
export type UppidiAgentUsage = z.infer<typeof UppidiAgentUsageSchema>;

/**
 * Live health signals projected from the daemon snapshot's `lastUsage` and
 * `activeTurn` (#560). Every field is optional and null-safe: a legacy payload
 * with no usage/turn data yields no metrics block, and the client renders no
 * gauge at all rather than a misleading zero.
 */
export const UppidiAgentMetricsSchema = z.object({
  /** Context window tokens consumed at last snapshot. */
  contextUsedTokens: z.number().optional(),
  /** Context window ceiling (for the utilisation ratio). */
  contextMaxTokens: z.number().optional(),
  /** Cached prompt tokens (for the cache-hit ratio). */
  cachedTokens: z.number().optional(),
  /** Last-turn input tokens. */
  inputTokens: z.number().optional(),
  /** Last-turn output tokens. */
  outputTokens: z.number().optional(),
  /** Cumulative USD spend reported by the daemon. */
  costUsd: z.number().optional(),
  /** ISO timestamp the current active turn began (clock-arc / turn duration). */
  activeTurnStartedAt: z.string().optional(),
  /** ISO timestamp the daemon flagged attention (permission-wait duration). */
  attentionTimestamp: z.string().optional(),
});
export type UppidiAgentMetrics = z.infer<typeof UppidiAgentMetricsSchema>;

/** Daemon attention reason for an agent awaiting operator input (#534). */
export const AgentAttentionReasonSchema = z.enum(["finished", "error", "permission", "input"]);
export type AgentAttentionReason = z.infer<typeof AgentAttentionReasonSchema>;

/**
 * A pending tool/permission request surfaced by the Paseo daemon (#534).
 * Mirrors the daemon `AgentPermissionRequest` shape closely enough for the
 * fleet queue to render a prompt and an adjudication command.
 */
export const PendingPermissionSchema = z.object({
  id: z.string(),
  requestId: z.string().optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  tool: z.string().optional(),
  kind: z.string().optional(),
  description: z.string().optional(),
  /** Provider-native request input parameters (may carry the target path). */
  input: z.record(z.string(), z.unknown()).optional(),
  /** Target scope/path the request applies to, extracted from `input` (#537). */
  scope: z.string().optional(),
});
export type PendingPermission = z.infer<typeof PendingPermissionSchema>;

const SCOPE_INPUT_KEYS = [
  "path",
  "paths",
  "directory",
  "directories",
  "dir",
  "cwd",
  "target",
  "scope",
  "file_path",
  "filePath",
  "file",
] as const;

const SCOPE_DESCRIPTION_PREFIX = /^\s*scope\s*:\s*/i;

function coerceScopeValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value)) {
    const parts = value
      .map(coerceScopeValue)
      .filter((v): v is string => Boolean(v));
    return parts.length > 0 ? parts.join(", ") : undefined;
  }
  return undefined;
}

/**
 * Extracts the target scope/path from a pending permission request (#537).
 * Prefers a recognized input key (`path`, `directory`, …); falls back to a
 * daemon `description` of the form `Scope: <path>` (the `external_directory`
 * shape) and finally to any `description`. Returns undefined when nothing
 * usable is present.
 */
export function extractPermissionScope(
  permission: Pick<PendingPermission, "input" | "description" | "scope">,
): string | undefined {
  const explicit = permission.scope?.trim();
  if (explicit) return explicit;
  const input = permission.input;
  if (input && typeof input === "object") {
    for (const key of SCOPE_INPUT_KEYS) {
      const found = coerceScopeValue((input as Record<string, unknown>)[key]);
      if (found) return found;
    }
  }
  const description = permission.description?.trim();
  if (!description) return undefined;
  const scoped = description.replace(SCOPE_DESCRIPTION_PREFIX, "").trim();
  return scoped || undefined;
}

/**
 * Structured block detail for a child agent awaiting input (#537): which
 * permission request is blocking it, the target scope, the tool/action, and
 * the exact adjudication command. Null when the agent is not blocked on a
 * single resolvable permission request.
 */
export const AgentBlockDetailSchema = z.object({
  /** Required permission request id (`paseo permit allow <agent> <id>`). */
  requiredPermissionId: z.string().optional(),
  /** Target scope/path the permission applies to, when the daemon exposes it. */
  scope: z.string().optional(),
  /** Human-readable action/tool label for the request. */
  action: z.string().optional(),
  /** Suggested adjudication command, e.g. `paseo permit allow <agent> <req>`. */
  command: z.string(),
});
export type AgentBlockDetail = z.infer<typeof AgentBlockDetailSchema>;

/**
 * Builds the structured block detail from an agent's pending permissions
 * (#537). Uses the first pending request as the required one and surfaces both
 * its scope and a ready-to-run adjudication command.
 */
export function buildAgentBlockDetail(
  agentId: string,
  permissions: PendingPermission[] | null | undefined,
): AgentBlockDetail | undefined {
  if (!Array.isArray(permissions) || permissions.length === 0) return undefined;
  const permission = permissions[0]!;
  const reqId = permission.id || permission.requestId;
  const detail: AgentBlockDetail = {
    command: getPermissionAdjudicationCommand(agentId, permission),
  };
  if (reqId) detail.requiredPermissionId = reqId;
  const scope = extractPermissionScope(permission);
  if (scope) detail.scope = scope;
  const action = getPendingPermissionAction(permission);
  if (action) detail.action = action;
  return detail;
}

/** Human-readable label for a pending permission prompt (#534). */
export function getPendingPermissionAction(permission: PendingPermission): string {
  return (
    permission.title?.trim() ||
    permission.tool?.trim() ||
    permission.name?.trim() ||
    permission.kind?.trim() ||
    "tool permission"
  );
}

/** Front Desk adjudication command to allow a pending permission request (#534). */
export function getPermissionAdjudicationCommand(
  agentId: string,
  permission?: PendingPermission | null,
): string {
  const reqId = permission?.id || permission?.requestId;
  return reqId ? `paseo permit allow ${agentId} ${reqId}` : `paseo permit allow ${agentId}`;
}

/**
 * An agent needs prominent attention when it has a pending permission prompt or
 * a non-benign attention flag set by the daemon (#534). Benign `finished`
 * signals are ignored so completed workers do not scream for an operator.
 */
export function agentRequiresAttention(agent: {
  pendingPermissions?: PendingPermission[] | null;
  requiresAttention?: boolean;
  attentionReason?: AgentAttentionReason | string | null;
} | null | undefined): boolean {
  if (!agent) return false;
  const permissions = Array.isArray(agent.pendingPermissions) ? agent.pendingPermissions : [];
  if (permissions.length > 0) return true;
  if (agent.requiresAttention !== true) return false;
  return agent.attentionReason !== "finished";
}

/** Reason string rendered alongside the Awaiting Input badge (#534). */
export function getAgentAttentionReason(agent: {
  attentionReason?: AgentAttentionReason | string | null;
}): string | undefined {
  const reason = agent.attentionReason;
  if (!reason) return undefined;
  switch (reason) {
    case "permission":
      return "permission request";
    case "input":
      return "operator input";
    case "error":
      return "error";
    case "finished":
      return "finished";
    default:
      return String(reason);
  }
}

export const UppidiAgentSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  name: z.string(),
  /**
   * Canonical role. When the hook router registry is reachable this is resolved
   * from `GET /frontdesk` / `GET /orchestrators`, never from the agent name;
   * otherwise it falls back to the name heuristic (#1078).
   */
  category: UppidiAgentCategorySchema,
  /**
   * Where `category` came from: the router registry or the display-name
   * heuristic. `name-heuristic` is display-only and not authoritative (#1078).
   */
  roleSource: z.enum(["registry", "name-heuristic"]).optional(),
  /** Name-derived category retained for divergence display; never authoritative (#1078). */
  nameCategory: UppidiAgentCategorySchema.optional(),
  /** True when the name heuristic disagrees with the registry role (#1078). */
  roleDivergent: z.boolean().optional(),
  /** Registry repo key this agent is the orchestrator for, from `GET /orchestrators` (#1078). */
  registryRepoKey: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().nullable().optional(),
  status: z.string(),
  cwd: z.string().optional(),
  created: z.string().optional(),
  updatedAt: z.string().optional(),
  lastActivityAt: z.string().nullable().optional(),
  workspaceId: z.string().optional(),
  parentId: z.string().nullable().optional(),
  parentName: z.string().optional(),
  parentCategory: UppidiAgentCategorySchema.optional(),
  deterministicState: DeterministicAgentStateSchema.default("unknown"),
  stateDetail: z.string().optional(),
  /**
   * Canonical subagent lifecycle state projected from `deterministicState`
   * (#537). Optional so legacy/partial payloads stay parseable; the server's
   * `normalizeRawAgent` always populates it — use `resolveAgentLifecycleState`
   * when reading raw payloads.
   */
  lifecycleState: AgentLifecycleStateSchema.optional(),
  /** Structured block detail when `lifecycleState === "waiting_for_input"` (#537). */
  blockDetail: AgentBlockDetailSchema.nullable().optional(),
  attributedWork: UppidiAgentWorkSchema.nullable().optional(),
  usage: UppidiAgentUsageSchema.nullable().optional(),
  /** Live health signals mapped from the daemon snapshot (#560). */
  metrics: UppidiAgentMetricsSchema.nullable().optional(),
  /** Last fatal daemon error string, used for the health error segment (#560). */
  lastError: z.string().nullable().optional(),
  url: z.string().optional(),
  worktree: z.string().optional(),
  project: z.string().optional(),
  isEnrolled: z.boolean().optional(),
  isPaused: z.boolean().optional(),
  hasOrchestrator: z.boolean().optional(),
  queuedHooksCount: z.number().optional(),
  isDetached: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).optional(),
  isMainDirty: z.boolean().optional(),
  mainDirtySummary: z.string().optional(),
  /** Checked-out branch of the primary repo root; `HEAD` when detached (#919). */
  repoHeadBranch: z.string().optional(),
  /** True when the primary repo root is not on `main` (detached HEAD included) (#919). */
  isRepoRootOffMain: z.boolean().optional(),
  /** Pending daemon permission prompts blocking this agent (#534). */
  pendingPermissions: z.array(PendingPermissionSchema).optional(),
  /** True when the agent is blocked awaiting operator clearance (#534). */
  requiresAttention: z.boolean().optional(),
  /** Daemon-provided contextual reason for the attention flag (#534). */
  attentionReason: AgentAttentionReasonSchema.nullable().optional(),
});
export type UppidiAgent = z.infer<typeof UppidiAgentSchema>;

export interface UppidiAgentTreeNode {
  agent: UppidiAgent;
  depth: number;
  children: UppidiAgentTreeNode[];
  isEnrolled?: boolean;
  isPaused?: boolean;
  hasOrchestrator?: boolean;
  queuedHooksCount?: number;
  isDetached?: boolean;
}

export const UppidiAgentTreeNodeSchema: z.ZodType<UppidiAgentTreeNode> = z.lazy(() =>
  z.object({
    agent: UppidiAgentSchema,
    depth: z.number(),
    children: z.array(UppidiAgentTreeNodeSchema).default([]),
    isEnrolled: z.boolean().optional(),
    isPaused: z.boolean().optional(),
    hasOrchestrator: z.boolean().optional(),
    queuedHooksCount: z.number().optional(),
    isDetached: z.boolean().optional(),
  })
);

export const AgentRoleDivergenceSchema = z.object({
  agentId: z.string(),
  agentName: z.string(),
  /** Category implied by the display name only. */
  nameCategory: UppidiAgentCategorySchema,
  /** Role the canonical registry actually assigns. */
  registryRole: UppidiAgentCategorySchema,
  reason: z.string(),
});
export type AgentRoleDivergence = z.infer<typeof AgentRoleDivergenceSchema>;

export const UppidiAgentsOutputSchema = z.object({
  ok: z.boolean(),
  /**
   * True when the hook router registry was reachable, so `category`, `frontDesk`
   * and `orchestrators` are registry-backed. False means they are the
   * display-name heuristic and must be shown as display-only (#1078).
   */
  registryAuthoritative: z.boolean().default(false),
  /** Agents whose display name contradicts their registry role (#1078). */
  roleDivergences: z.array(AgentRoleDivergenceSchema).default([]),
  frontDesk: z.array(UppidiAgentSchema).default([]),
  orchestrators: z.array(UppidiAgentSchema).default([]),
  workers: z.array(UppidiAgentSchema).default([]),
  tree: z.array(UppidiAgentTreeNodeSchema).default([]),
  enrolledRepos: z.array(z.string()).default([]),
  pausedRepos: z.array(z.string()).default([]),
  kanbanOnlyRepos: z.array(z.string()).default([]),
  dormantRepos: z.array(z.string()).default([]),
  repoQueuedHooks: z.record(z.string(), z.number()).default({}),
  totalCount: z.number().default(0),
  runningCount: z.number().default(0),
  idleCount: z.number().default(0),
  errorCount: z.number().default(0),
  error: z.string().optional(),
});
export type UppidiAgentsOutput = z.infer<typeof UppidiAgentsOutputSchema>;

export { fleetRosterContract } from "@xpufx/backend-fleet/shared";

// Role Model Configuration (Issue #371)
export const RoleModelConfigSchema = z.object({
  role: z.string(),
  primaryModel: z.string(),
  fallbackGroup: z.array(z.string()).default([]),
});
export type RoleModelConfig = z.infer<typeof RoleModelConfigSchema>;

export const UppidiRoleModelsOutputSchema = z.object({
  ok: z.boolean(),
  roles: z.record(z.string(), RoleModelConfigSchema).default({}),
  availableModels: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type UppidiRoleModelsOutput = z.infer<typeof UppidiRoleModelsOutputSchema>;

export const uppidiRoleModelsContract = defineContract({
  name: "uppidi-fleet.role-models",
  description: "Get model and fallback group configuration for each agent role",
  input: z.object({}),
  output: UppidiRoleModelsOutputSchema,
});

export const UppidiSetRoleModelInputSchema = z.object({
  role: z.string(),
  primaryModel: z.string(),
  fallbackGroup: z.array(z.string()).optional(),
});
export type UppidiSetRoleModelInput = z.infer<typeof UppidiSetRoleModelInputSchema>;

export const UppidiSetRoleModelOutputSchema = z.object({
  ok: z.boolean(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiSetRoleModelOutput = z.infer<typeof UppidiSetRoleModelOutputSchema>;

export const uppidiSetRoleModelContract = defineContract({
  name: "uppidi-fleet.set-role-model",
  description: "Set primary model and optional fallback group for an agent role",
  input: UppidiSetRoleModelInputSchema,
  output: UppidiSetRoleModelOutputSchema,
});

// Fleet model-resolution alerts (#1011). A persistent record raised when the
// configured orchestrator chain cannot be satisfied by any live enabled
// provider: the spawn fails loud and the operator sees this banner instead of a
// silent hardcoded substitution.
export const DroppedModelCandidateSchema = z.object({
  key: z.string(),
  provider: z.string(),
  model: z.string(),
  reason: z.enum(["provider_disabled", "quota_exhausted"]),
});
export type DroppedModelCandidate = z.infer<typeof DroppedModelCandidateSchema>;

export const FleetModelAlertSchema = z.object({
  repo: z.string(),
  role: z.string().default("orchestrator"),
  message: z.string(),
  configuredChain: z.array(z.string()).default([]),
  dropped: z.array(DroppedModelCandidateSchema).default([]),
  availableProviders: z.array(z.string()).nullable().default(null),
  createdAt: z.string(),
});
export type FleetModelAlert = z.infer<typeof FleetModelAlertSchema>;

export const UppidiFleetAlertsOutputSchema = z.object({
  ok: z.boolean(),
  alerts: z.array(FleetModelAlertSchema).default([]),
  error: z.string().optional(),
});
export type UppidiFleetAlertsOutput = z.infer<typeof UppidiFleetAlertsOutputSchema>;

export const uppidiFleetAlertsContract = defineContract({
  name: "uppidi-fleet.model-alerts",
  description: "List persistent fleet model-resolution alerts raised on total chain exhaustion (#1011)",
  input: z.object({}),
  output: UppidiFleetAlertsOutputSchema,
});

// Fleet Skills (Issue #883)
export const FleetSkillIdSchema = z.enum(["orchestrator", "front-desk", "coding-agent"]);
export type FleetSkillId = z.infer<typeof FleetSkillIdSchema>;

/** Where the effective skill text was read from: a saved override, the canonical `platform/skills` copy, or the bundled fallback. */
export const SkillOriginSchema = z.enum(["override", "canonical", "bundled"]);
export type SkillOrigin = z.infer<typeof SkillOriginSchema>;

export const FleetSkillSchema = z.object({
  id: FleetSkillIdSchema,
  title: z.string(),
  description: z.string().optional(),
  content: z.string(),
  origin: SkillOriginSchema,
  updatedAt: z.string().optional(),
});
export type FleetSkill = z.infer<typeof FleetSkillSchema>;

export const UppidiSkillsOutputSchema = z.object({
  ok: z.boolean(),
  skills: z.array(FleetSkillSchema).default([]),
  error: z.string().optional(),
});
export type UppidiSkillsOutput = z.infer<typeof UppidiSkillsOutputSchema>;

export const uppidiSkillsContract = defineContract({
  name: "uppidi-fleet.skills",
  description: "Get every fleet skill with its effective content and origin (override, canonical, or bundled)",
  input: z.object({}),
  output: UppidiSkillsOutputSchema,
});

export const UppidiSetSkillInputSchema = z.object({
  id: z.string(),
  /** New override text, or null to reset the skill back to the bundled default. */
  content: z.string().nullable(),
});
export type UppidiSetSkillInput = z.infer<typeof UppidiSetSkillInputSchema>;

export const UppidiSetSkillOutputSchema = z.object({
  ok: z.boolean(),
  skill: FleetSkillSchema.optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiSetSkillOutput = z.infer<typeof UppidiSetSkillOutputSchema>;

export const uppidiSetSkillContract = defineContract({
  name: "uppidi-fleet.set-skill",
  description: "Save a skill override or reset it back to the bundled default",
  input: UppidiSetSkillInputSchema,
  output: UppidiSetSkillOutputSchema,
});

// CI Runner List and Status (Issue #366; re-sourced to the Forgejo API in #632)
export const UppidiRunnerScopeSchema = z.enum(["repo", "org", "user"]);
export type UppidiRunnerScope = z.infer<typeof UppidiRunnerScopeSchema>;

/**
 * A CI runner exactly as the Forgejo runners API reports it. Forgejo's
 * `ActionRunner` carries no last-seen timestamp and no job attribution, so
 * this contract deliberately has no `lastSeen` / `lastJob` field: an absent
 * field cannot be filled in with a plausible-looking string (#632).
 */
export const UppidiRunnerSchema = z.object({
  /** Forgejo runner uuid, or the numeric runner id when no uuid is returned. */
  id: z.string(),
  name: z.string(),
  /** Runner status verbatim from the API (`active`, `idle`, `offline`, …). */
  status: z.string(),
  /**
   * Derived server-side: true only when the API positively reports the runner
   * as `active` or `idle`. An absent or unrecognised status is never capacity.
   */
  available: z.boolean().default(false),
  /** Which Forgejo runner scope this runner was read from. */
  scope: UppidiRunnerScopeSchema,
  labels: z.array(z.string()).default([]),
  description: z.string().optional(),
  version: z.string().optional(),
  ephemeral: z.boolean().optional(),
});
export type UppidiRunner = z.infer<typeof UppidiRunnerSchema>;

/**
 * A container running on this workstation. Deliberately a separate shape from
 * `UppidiRunner`: a developer's local container is not CI capacity and must
 * never be counted as such.
 */
export const UppidiLocalRunnerSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Raw container state, e.g. `running`. */
  status: z.string(),
  image: z.string().optional(),
  /** Only set when the container runtime reports a creation time. */
  createdAt: z.string().optional(),
});
export type UppidiLocalRunner = z.infer<typeof UppidiLocalRunnerSchema>;

/** Per-query provenance, including every failure, so a red panel is diagnosable. */
export const RunnerSourceSchema = z.object({
  /** `repo` / `org` / `user` for Forgejo scopes, `local` for podman. */
  key: z.string(),
  kind: z.enum([
    "forgejo-runners",
    "local-containers",
    "scaler-telemetry",
    "admin-runners",
  ]),
  /** API path or command that was queried, for display. */
  endpoint: z.string().optional(),
  ok: z.boolean(),
  /** Present only for an HTTP-level rejection; absent for a transport failure. */
  failure: z.enum(["unreachable", "http"]).optional(),
  httpStatus: z.number().optional(),
  runnerCount: z.number().optional(),
  error: z.string().optional(),
});
export type UppidiRunnerSource = z.infer<typeof RunnerSourceSchema>;

/**
 * Aggregate reachability of the runner query. None of these values implies
 * runners exist:
 *   - `ok`         — the API answered and reported at least one runner
 *   - `empty`      — the API answered authoritatively: there are no runners
 *   - `unreachable`— the API could not be reached; capacity is unknown
 *   - `forbidden`  — the API rejected the token; capacity is unknown
 */
export const UppidiFleetStatusSchema = z.enum(["ok", "empty", "unreachable", "forbidden"]);
export type UppidiFleetStatus = z.infer<typeof UppidiFleetStatusSchema>;

export interface RunnerStatusConfig {
  badgeVariant: "success" | "info" | "warning" | "danger" | "neutral";
  available: boolean;
}

/**
 * Presentation and capacity for a Forgejo runner status string. The colour is
 * left to the caller's theme (`getStatusColor`) so there is one source of truth
 * for it.
 *
 * Availability is positive-only: only a status the API positively reports as
 * `active` or `idle` counts as CI capacity. Anything else — `offline`, blank,
 * or a value this build has not seen — resolves to unavailable, so an
 * unresolvable status can never inflate the capacity number (#632).
 */
export function getRunnerStatusConfig(status?: string | null): RunnerStatusConfig {
  switch ((status ?? "").trim().toLowerCase()) {
    case "active":
      return { badgeVariant: "success", available: true };
    case "idle":
      return { badgeVariant: "info", available: true };
    case "offline":
      return { badgeVariant: "danger", available: false };
    default:
      return { badgeVariant: "neutral", available: false };
  }
}

export const UppidiRunnersOutputSchema = z.object({
  /** True only when the Forgejo API answered, including an authoritative empty fleet. */
  ok: z.boolean(),
  fleetStatus: UppidiFleetStatusSchema.default("unreachable"),
  /** Forgejo-registered CI runners only. Zero is a valid, meaningful state. */
  runners: z.array(UppidiRunnerSchema).default([]),
  totalCount: z.number().default(0),
  /** Real CI capacity: runners the API reports as `active` or `idle`. */
  onlineCount: z.number().default(0),
  sources: z.array(RunnerSourceSchema).default([]),
  /** Containers on this host, reported separately and never counted as capacity. */
  localRunners: z.array(UppidiLocalRunnerSchema).default([]),
  error: z.string().optional(),
});
export type UppidiRunnersOutput = z.infer<typeof UppidiRunnersOutputSchema>;

export const UppidiRunnersInputSchema = z.object({
  repo: z.string().optional(),
});
export type UppidiRunnersInput = z.infer<typeof UppidiRunnersInputSchema>;

export const uppidiRunnersContract = defineContract({
  name: "uppidi-fleet.runners",
  description: "Get CI runner fleet status and labels for repository actions",
  input: UppidiRunnersInputSchema,
  output: UppidiRunnersOutputSchema,
});

export const UppidiFleetScaleHostSchema = z.object({
  ok: z.boolean(),
  cpuPct: z.number().optional(),
  memoryPct: z.number().optional(),
  runnerCount: z.number().optional(),
  onlineCount: z.number().optional(),
  error: z.string().optional(),
});
export type UppidiFleetScaleHost = z.infer<typeof UppidiFleetScaleHostSchema>;

export const uppidiFleetScaleHostContract = defineContract({
  name: "uppidi-fleet.scale-host",
  description: "Get scaler host telemetry (CPU, memory, runner capacity)",
  input: z.object({}),
  output: UppidiFleetScaleHostSchema,
});

export const UppidiFleetDrainHostSchema = z.object({
  ok: z.boolean(),
  dinDRunning: z.boolean().optional(),
  dinDHealthy: z.boolean().optional(),
  error: z.string().optional(),
});
export type UppidiFleetDrainHost = z.infer<typeof UppidiFleetDrainHostSchema>;

export const uppidiFleetDrainHostContract = defineContract({
  name: "uppidi-fleet.drain-host",
  description: "Get DinD (Docker-in-Docker) status",
  input: z.object({}),
  output: UppidiFleetDrainHostSchema,
});

// Autonomous Fleet Capability & Benchmark Metrics (Issue #373 / Platform #18)
export const TaskProfileMetricsSchema = z.object({
  taskProfile: z.string(),
  taskProfileLabel: z.string(),
  description: z.string(),
  trialsCount: z.number().default(0),
  passRate: z.number().default(0),
  reworkRate: z.number().default(0),
  medianWallMs: z.number().default(0),
  confidence: z.enum(["high", "moderate", "low", "inconclusive"]).default("high"),
  failureBreakdown: z.object({
    quota: z.number().default(0),
    timeout: z.number().default(0),
    toolFailure: z.number().default(0),
    checkFailure: z.number().default(0),
  }),
  advisory: z.string(),
});
export type TaskProfileMetrics = z.infer<typeof TaskProfileMetricsSchema>;

export const CandidateModelMetricsSchema = z.object({
  model: z.string(),
  provider: z.string(),
  configProfile: z.string().default("default"),
  overallPassRate: z.number().default(0),
  totalTrials: z.number().default(0),
  medianWallMs: z.number().default(0),
  recommendedRoles: z.array(z.string()).default([]),
  profiles: z.array(TaskProfileMetricsSchema).default([]),
  // Additive empirical-rollup fields (#560/#373). Absent on the retired
  // baseline matrix; populated when a candidate is derived from live receipts.
  medianContextUtilizationPct: z.number().optional(),
  cacheHitRatioPct: z.number().optional(),
  costUsd: z.number().optional(),
  errorCount: z.number().optional(),
  turnsCompleted: z.number().optional(),
  agentCount: z.number().optional(),
  receiptCount: z.number().optional(),
  lastReceiptAt: z.string().optional(),
});
export type CandidateModelMetrics = z.infer<typeof CandidateModelMetricsSchema>;

/**
 * One minimized, per-provider/model rollup receipt (#560 / platform#18). Counts,
 * ratios, and durations only — never transcripts, prompts, or code. Produced on
 * the watchdog tick and appended to scoped storage
 * `~/.paseo/plugin-data/xpufx/uppidi-fleet/metrics.json` (with backward-compatible
 * migration from legacy `~/.paseo/uppidi-fleet-metrics.json`).
 */
export const RollupReceiptSchema = z.object({
  ts: z.string(),
  provider: z.string(),
  model: z.string(),
  turnsCompleted: z.number().default(0),
  agentCount: z.number().default(0),
  medianContextUtilizationPct: z.number().default(0),
  cacheHitRatioPct: z.number().default(0),
  costUsd: z.number().default(0),
  errorCount: z.number().default(0),
  medianTurnDurationMs: z.number().default(0),
});
export type RollupReceipt = z.infer<typeof RollupReceiptSchema>;

export const UppidiFleetMetricsInputSchema = z.object({
  taskProfile: z.string().optional(),
  model: z.string().optional(),
});
export type UppidiFleetMetricsInput = z.infer<typeof UppidiFleetMetricsInputSchema>;

export const UppidiFleetMetricsOutputSchema = z.object({
  ok: z.boolean(),
  candidates: z.array(CandidateModelMetricsSchema).default([]),
  taskProfiles: z.array(z.string()).default([]),
  totalEvaluatedTrials: z.number().default(0),
  privacyNotice: z.string().default(""),
  updatedAt: z.string().optional(),
  /**
   * Provenance of the served matrix (#560): `empirical` when derived from live
   * rollup receipts, `empty` when no receipts exist yet. The retired baseline
   * matrix is never served, so this is always one of these two.
   */
  dataSource: z.enum(["empirical", "empty"]).default("empty"),
  /** Count of distinct models in the served matrix (badge payload). */
  modelCount: z.number().default(0),
  error: z.string().optional(),
});
export type UppidiFleetMetricsOutput = z.infer<typeof UppidiFleetMetricsOutputSchema>;

export const uppidiFleetMetricsContract = defineContract({
  name: "uppidi-fleet.metrics",
  description: "Get autonomous fleet capability and task benchmark metrics matrix (platform#18)",
  input: UppidiFleetMetricsInputSchema,
  output: UppidiFleetMetricsOutputSchema,
});

// In-Process Telemetry & Composite Indices Contracts (#1173 / platform#350)
export const ModelCompositeIndicesSchema = z.object({
  fdsi: z.number().default(0),
  workerRoi: z.number().default(0),
  orchestratorVigilance: z.number().default(0),
  toolThrashingIndex: z.number().default(0),
  contextDecayRisk: z.number().default(0),
});
export type ModelCompositeIndices = z.infer<typeof ModelCompositeIndicesSchema>;

export const ModelTelemetrySummarySchema = z.object({
  provider: z.string(),
  model: z.string(),
  role: z.string().optional(),
  window: z.enum(["7d", "30d", "all"]).default("7d"),
  turnsCompleted: z.number().default(0),
  turnsFailed: z.number().default(0),
  turnsInterrupted: z.number().default(0),
  totalTokens: z.number().default(0),
  inputTokens: z.number().default(0),
  outputTokens: z.number().default(0),
  cachedTokens: z.number().default(0),
  reasoningTokens: z.number().default(0),
  medianTokensPerSecond: z.number().default(0),
  medianTurnDurationMs: z.number().default(0),
  medianContextUtilizationPct: z.number().default(0),
  cacheHitRatioPct: z.number().default(0),
  costUsd: z.number().default(0),
  compositeIndices: ModelCompositeIndicesSchema.default({
    fdsi: 0,
    workerRoi: 0,
    orchestratorVigilance: 0,
    toolThrashingIndex: 0,
    contextDecayRisk: 0,
  }),
  lastTurnAt: z.string().optional(),
});
export type ModelTelemetrySummary = z.infer<typeof ModelTelemetrySummarySchema>;

export const UppidiModelTelemetryQueryInputSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  window: z.enum(["7d", "30d", "all"]).default("7d"),
  role: z.string().optional(),
});
export type UppidiModelTelemetryQueryInput = z.infer<typeof UppidiModelTelemetryQueryInputSchema>;

export const UppidiModelTelemetryQueryOutputSchema = z.object({
  ok: z.boolean(),
  window: z.enum(["7d", "30d", "all"]),
  models: z.array(ModelTelemetrySummarySchema).default([]),
  recordsCount: z.number().default(0),
  updatedAt: z.string(),
  error: z.string().optional(),
});
export type UppidiModelTelemetryQueryOutput = z.infer<typeof UppidiModelTelemetryQueryOutputSchema>;

export const uppidiModelTelemetryQueryContract = defineContract({
  name: "uppidi-fleet.model-telemetry-query",
  description: "Query in-process telemetry tap, model profiling matrix, and metrics rollup matching composite index schemas",
  input: UppidiModelTelemetryQueryInputSchema,
  output: UppidiModelTelemetryQueryOutputSchema,
});

// Fixed-Window Token Usage Store & RRD Rollup Contracts (#1538)
export const TokenBucketResolutionSchema = z.enum(["5m", "1h", "1d"]);
export type TokenBucketResolution = z.infer<typeof TokenBucketResolutionSchema>;

export const TokenBucketSummarySchema = z.object({
  slotStart: z.string(),
  slotDurationMs: z.number(),
  resolution: TokenBucketResolutionSchema,
  repo: z.string().nullable().optional(),
  agentId: z.string(),
  role: z.string().nullable().optional(),
  isIdleMaintenance: z.boolean().default(false),
  promptTokens: z.number().default(0),
  completionTokens: z.number().default(0),
  cachedTokens: z.number().default(0),
  reasoningTokens: z.number().default(0),
  totalTokens: z.number().default(0),
  costUsd: z.number().default(0),
  turnCount: z.number().default(0),
  durationMs: z.number().default(0),
});
export type TokenBucketSummary = z.infer<typeof TokenBucketSummarySchema>;

export const TokenUsageTotalsSchema = z.object({
  totalPromptTokens: z.number().default(0),
  totalCompletionTokens: z.number().default(0),
  totalCachedTokens: z.number().default(0),
  totalReasoningTokens: z.number().default(0),
  totalTokens: z.number().default(0),
  totalCostUsd: z.number().default(0),
  totalTurns: z.number().default(0),
  totalDurationMs: z.number().default(0),
  idlePromptTokens: z.number().default(0),
  idleCompletionTokens: z.number().default(0),
  idleCachedTokens: z.number().default(0),
  idleReasoningTokens: z.number().default(0),
  idleTokens: z.number().default(0),
  idleCostUsd: z.number().default(0),
  idleTurns: z.number().default(0),
  idleDurationMs: z.number().default(0),
  activePromptTokens: z.number().default(0),
  activeCompletionTokens: z.number().default(0),
  activeCachedTokens: z.number().default(0),
  activeReasoningTokens: z.number().default(0),
  activeTokens: z.number().default(0),
  activeCostUsd: z.number().default(0),
  activeTurns: z.number().default(0),
  activeDurationMs: z.number().default(0),
});
export type TokenUsageTotals = z.infer<typeof TokenUsageTotalsSchema>;

export const TokenUsageQueryInputSchema = z.object({
  resolution: TokenBucketResolutionSchema.default("1h"),
  window: z.enum(["24h", "7d", "30d", "all"]).optional(),
  repo: z.string().optional(),
  agentId: z.string().optional(),
  role: z.string().optional(),
  isIdleMaintenance: z.boolean().optional(),
  since: z.number().optional(),
  until: z.number().optional(),
});
export type TokenUsageQueryInput = z.infer<typeof TokenUsageQueryInputSchema>;

export const TokenUsageQueryOutputSchema = z.object({
  ok: z.boolean(),
  resolution: TokenBucketResolutionSchema,
  buckets: z.array(TokenBucketSummarySchema).default([]),
  summary: TokenUsageTotalsSchema,
  slotsCount: z.number().default(0),
  updatedAt: z.string(),
  error: z.string().optional(),
});
export type TokenUsageQueryOutput = z.infer<typeof TokenUsageQueryOutputSchema>;

export const uppidiTokenUsageQueryContract = defineContract({
  name: "uppidi-fleet.token-usage-query",
  description: "Query space-efficient fixed-window RRD token usage rollups by repo, agent, role, and idle vs active turns",
  input: TokenUsageQueryInputSchema,
  output: TokenUsageQueryOutputSchema,
});

// Agent Archive Contracts (Issue #402, #1115)
export const UppidiArchiveAgentInputSchema = z.object({
  agentId: z.string(),
  reason: z.string().min(1),
});
export type UppidiArchiveAgentInput = z.infer<typeof UppidiArchiveAgentInputSchema>;

export const UppidiArchiveAgentOutputSchema = z.object({
  ok: z.boolean(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiArchiveAgentOutput = z.infer<typeof UppidiArchiveAgentOutputSchema>;

export const uppidiArchiveAgentContract = defineContract({
  name: "uppidi-fleet.archive-agent",
  description: "Archive an individual Paseo agent",
  input: UppidiArchiveAgentInputSchema,
  output: UppidiArchiveAgentOutputSchema,
});

export const UppidiArchiveInactiveAgentsInputSchema = z.object({
  agentIds: z.array(z.string()).optional(),
  reason: z.string().min(1),
});
export type UppidiArchiveInactiveAgentsInput = z.infer<typeof UppidiArchiveInactiveAgentsInputSchema>;

export const UppidiArchiveInactiveAgentsOutputSchema = z.object({
  ok: z.boolean(),
  archivedCount: z.number().default(0),
  archivedIds: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiArchiveInactiveAgentsOutput = z.infer<typeof UppidiArchiveInactiveAgentsOutputSchema>;

export const uppidiArchiveInactiveAgentsContract = defineContract({
  name: "uppidi-fleet.archive-inactive-agents",
  description: "Bulk archive inactive, closed, or failed agents (never running, working, or orchestrator/frontdesk)",
  input: UppidiArchiveInactiveAgentsInputSchema,
  output: UppidiArchiveInactiveAgentsOutputSchema,
});

// Front Desk & Orchestrator Lifecycle + Muting Contracts (Issue #426)
export const UppidiCreateFrontDeskInputSchema = z.object({
  model: z.string().optional(),
  prompt: z.string().optional(),
  title: z.string().optional(),
});
export type UppidiCreateFrontDeskInput = z.infer<typeof UppidiCreateFrontDeskInputSchema>;

export const UppidiCreateFrontDeskOutputSchema = z.object({
  ok: z.boolean(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiCreateFrontDeskOutput = z.infer<typeof UppidiCreateFrontDeskOutputSchema>;

export const uppidiCreateFrontDeskContract = defineContract({
  name: "uppidi-fleet.create-front-desk",
  description: "Create a fresh Front Desk liaison session",
  input: UppidiCreateFrontDeskInputSchema,
  output: UppidiCreateFrontDeskOutputSchema,
});

export const UppidiReplaceFrontDeskInputSchema = z.object({
  existingAgentId: z.string().optional(),
  model: z.string().optional(),
  prompt: z.string().optional(),
  title: z.string().optional(),
});
export type UppidiReplaceFrontDeskInput = z.infer<typeof UppidiReplaceFrontDeskInputSchema>;

export const UppidiReplaceFrontDeskOutputSchema = z.object({
  ok: z.boolean(),
  oldAgentId: z.string().optional(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiReplaceFrontDeskOutput = z.infer<typeof UppidiReplaceFrontDeskOutputSchema>;

export const uppidiReplaceFrontDeskContract = defineContract({
  name: "uppidi-fleet.replace-front-desk",
  description: "Retire/archive existing Front Desk session and spawn a fresh one",
  input: UppidiReplaceFrontDeskInputSchema,
  output: UppidiReplaceFrontDeskOutputSchema,
});

export const UppidiAddOrchestratorInputSchema = z.object({
  repo: z.string(),
  workspacePath: z.string().optional(),
  model: z.string().optional(),
  prompt: z.string().optional(),
  title: z.string().optional(),
  /** Caller agent id used by the two-tier spawn authority guard (#573). */
  callerAgentId: z.string().optional(),
});
export type UppidiAddOrchestratorInput = z.infer<typeof UppidiAddOrchestratorInputSchema>;

export const UppidiAddOrchestratorOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiAddOrchestratorOutput = z.infer<typeof UppidiAddOrchestratorOutputSchema>;

export const uppidiAddOrchestratorContract = defineContract({
  name: "uppidi-fleet.add-orchestrator",
  description: "Provision an orchestrator in a repository workspace",
  input: UppidiAddOrchestratorInputSchema,
  output: UppidiAddOrchestratorOutputSchema,
});

export const UppidiReplaceOrchestratorInputSchema = z.object({
  repo: z.string(),
  existingAgentId: z.string().optional(),
  workspacePath: z.string().optional(),
  model: z.string().optional(),
  prompt: z.string().optional(),
  title: z.string().optional(),
  /** Caller agent id used by the two-tier spawn authority guard (#573). */
  callerAgentId: z.string().optional(),
});
export type UppidiReplaceOrchestratorInput = z.infer<typeof UppidiReplaceOrchestratorInputSchema>;

export const UppidiReplaceOrchestratorOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  oldAgentId: z.string().optional(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiReplaceOrchestratorOutput = z.infer<typeof UppidiReplaceOrchestratorOutputSchema>;

export const uppidiReplaceOrchestratorContract = defineContract({
  name: "uppidi-fleet.replace-orchestrator",
  description: "Retire/archive existing orchestrator session and spawn a new one",
  input: UppidiReplaceOrchestratorInputSchema,
  output: UppidiReplaceOrchestratorOutputSchema,
});

export const UppidiToggleRepoPauseInputSchema = z.object({
  repo: z.string(),
  paused: z.boolean().optional(),
});
export type UppidiToggleRepoPauseInput = z.infer<typeof UppidiToggleRepoPauseInputSchema>;

export const UppidiToggleRepoPauseOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  isPaused: z.boolean(),
  pausedRepos: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiToggleRepoPauseOutput = z.infer<typeof UppidiToggleRepoPauseOutputSchema>;

export const uppidiToggleRepoPauseContract = defineContract({
  name: "uppidi-fleet.toggle-repo-pause",
  description: "Pause or unpause per-repository webhook processing / circuit breaker",
  input: UppidiToggleRepoPauseInputSchema,
  output: UppidiToggleRepoPauseOutputSchema,
});

// Repository Automation Tier (#1282)
export const AutomationTierSchema = z.enum(["full-active", "paused", "kanban-only"]);
export type AutomationTierValue = z.infer<typeof AutomationTierSchema>;

export const UppidiToggleRepoAutomationTierInputSchema = z.object({
  repo: z.string(),
  tier: AutomationTierSchema,
});
export type UppidiToggleRepoAutomationTierInput = z.infer<
  typeof UppidiToggleRepoAutomationTierInputSchema
>;

export const UppidiToggleRepoAutomationTierOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  tier: AutomationTierSchema,
  isPaused: z.boolean().default(false),
  isKanbanOnly: z.boolean().default(false),
  pausedRepos: z.array(z.string()).default([]),
  kanbanOnlyRepos: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiToggleRepoAutomationTierOutput = z.infer<
  typeof UppidiToggleRepoAutomationTierOutputSchema
>;

export const uppidiToggleRepoAutomationTierContract = defineContract({
  name: "uppidi-fleet.toggle-repo-automation-tier",
  description: "Set a repository's 3-tier automation posture (full-active, paused, kanban-only)",
  input: UppidiToggleRepoAutomationTierInputSchema,
  output: UppidiToggleRepoAutomationTierOutputSchema,
});

// Repository Enrollment (Issue #867)
export const UppidiRepoSchema = z.object({
  key: z.string(),
  name: z.string(),
  fullName: z.string(),
  owner: z.string(),
  host: z.string(),
  url: z.string(),
  private: z.boolean(),
  enrolled: z.boolean(),
  paused: z.boolean(),
  /** 3-tier automation posture (#1282). */
  automationTier: AutomationTierSchema.default("full-active"),
  hasOrchestrator: z.boolean().default(false).optional(),
  isDormant: z.boolean().default(false).optional(),
  dormant: z.boolean().default(false).optional(),
  queueDepth: z.number().default(0).optional(),
});
export type UppidiRepo = z.infer<typeof UppidiRepoSchema>;

export const UppidiReposInputSchema = z.object({
  query: z.string().optional(),
});
export type UppidiReposInput = z.infer<typeof UppidiReposInputSchema>;

export const UppidiReposOutputSchema = z.object({
  ok: z.boolean(),
  repos: z.array(UppidiRepoSchema).default([]),
  error: z.string().optional(),
});
export type UppidiReposOutput = z.infer<typeof UppidiReposOutputSchema>;

export const uppidiReposContract = defineContract({
  name: "uppidi-fleet.repos",
  description: "List repositories from Forgejo with enrollment and pause status",
  input: UppidiReposInputSchema,
  output: UppidiReposOutputSchema,
});

export const UppidiEnrollRepoInputSchema = z.object({
  repo: z.string(),
});
export type UppidiEnrollRepoInput = z.infer<typeof UppidiEnrollRepoInputSchema>;

export const UppidiEnrollRepoOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  enrolledRepos: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiEnrollRepoOutput = z.infer<typeof UppidiEnrollRepoOutputSchema>;

export const uppidiEnrollRepoContract = defineContract({
  name: "uppidi-fleet.enroll-repo",
  description: "Enroll repository into fleet roster",
  input: UppidiEnrollRepoInputSchema,
  output: UppidiEnrollRepoOutputSchema,
});

export const UppidiUnenrollRepoInputSchema = z.object({
  repo: z.string(),
  reason: z.string().min(1),
});
export type UppidiUnenrollRepoInput = z.infer<typeof UppidiUnenrollRepoInputSchema>;

export const UppidiUnenrollRepoOutputSchema = z.object({
  ok: z.boolean(),
  repo: z.string(),
  enrolledRepos: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiUnenrollRepoOutput = z.infer<typeof UppidiUnenrollRepoOutputSchema>;

export const uppidiUnenrollRepoContract = defineContract({
  name: "uppidi-fleet.unenroll-repo",
  description: "Unenroll repository from fleet roster",
  input: UppidiUnenrollRepoInputSchema,
  output: UppidiUnenrollRepoOutputSchema,
});


// Fleet Teardown (Issue #742, #1115)
export const FleetTeardownTargetSchema = z.enum(["workers", "orchestrators", "frontdesk"]);
export type FleetTeardownTarget = z.infer<typeof FleetTeardownTargetSchema>;

export const FleetTeardownInputSchema = z.object({
  targets: z.array(FleetTeardownTargetSchema).min(1),
  confirm: z.literal(true),
  reason: z.string().min(1),
  drain: z.boolean().optional(),
  drainTimeoutMs: z.number().int().positive().default(30000).optional(),
});
export type FleetTeardownInput = z.infer<typeof FleetTeardownInputSchema>;

export const FleetTeardownOutputSchema = z.object({
  ok: z.boolean(),
  tornDown: z.object({
    workers: z.number().default(0),
    orchestrators: z.number().default(0),
    frontdesk: z.number().default(0),
  }),
  errors: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type FleetTeardownOutput = z.infer<typeof FleetTeardownOutputSchema>;

export const uppidiFleetTeardownContract = defineContract({
  name: "uppidi-fleet.fleet-teardown",
  description: "Teardown (archive) fleet agents by category: workers, orchestrators, or frontdesk",
  input: FleetTeardownInputSchema,
  output: FleetTeardownOutputSchema,
});

// Fleet Reset State (Issue #764, #1115)
export const FleetResetStateInputSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().min(1),
  notifyOrchestrators: z.boolean().default(true).optional(),
});
export type FleetResetStateInput = z.infer<typeof FleetResetStateInputSchema>;

export const FleetResetStateOutputSchema = z.object({
  ok: z.boolean(),
  cleared: z.object({
    boardStateFiles: z.number().default(0),
    queueFiles: z.number().default(0),
    cacheFiles: z.number().default(0),
  }),
  notifiedOrchestrators: z.number().default(0),
  errors: z.array(z.string()).default([]),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type FleetResetStateOutput = z.infer<typeof FleetResetStateOutputSchema>;

export const uppidiFleetResetStateContract = defineContract({
  name: "uppidi-fleet.reset-state",
  description: "Reset fleet state: purge stale cache, board status, queues, and notify orchestrators",
  input: FleetResetStateInputSchema,
  output: FleetResetStateOutputSchema,
});

// Fleet HALT / RESUME (Issue #1013, #1115) — operator controls over the canonical ALL
// HALT from #994. The input confirm literal mirrors teardown/reset so the
// dashboard must arm an explicit confirmation before freezing the fleet.
export const FleetHaltInputSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().min(1),
});
export type FleetHaltInput = z.infer<typeof FleetHaltInputSchema>;

export const FleetHaltOutputSchema = z.object({
  ok: z.boolean(),
  halted: z.boolean().default(false),
  alreadyHalted: z.boolean().default(false),
  teardownInProgress: z.boolean().default(false),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type FleetHaltOutput = z.infer<typeof FleetHaltOutputSchema>;

export const uppidiFleetHaltContract = defineContract({
  name: "uppidi-fleet.fleet-halt",
  description:
    "Engage the canonical ALL HALT: pause queue ingress/processing, stop background loops, suppress auto-provisioning",
  input: FleetHaltInputSchema,
  output: FleetHaltOutputSchema,
});

export const FleetResumeInputSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().min(1),
});
export type FleetResumeInput = z.infer<typeof FleetResumeInputSchema>;

export const FleetResumeOutputSchema = z.object({
  ok: z.boolean(),
  halted: z.boolean().default(false),
  teardownInProgress: z.boolean().default(false),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type FleetResumeOutput = z.infer<typeof FleetResumeOutputSchema>;

export const uppidiFleetResumeContract = defineContract({
  name: "uppidi-fleet.fleet-resume",
  description: "Clear the canonical ALL HALT and resume queue ingress/processing",
  input: FleetResumeInputSchema,
  output: FleetResumeOutputSchema,
});

// ──────────────────────────────────────────────────────────────────────────
// Unified fleet control mode selector (#1373)
// ──────────────────────────────────────────────────────────────────────────

export const FleetSetModeInputSchema = z.object({
  mode: FleetModeSchema,
  confirm: z.boolean().default(true),
  reason: z.string().optional(),
});
export type FleetSetModeInput = z.infer<typeof FleetSetModeInputSchema>;

export const FleetSetModeOutputSchema = z.object({
  ok: z.boolean(),
  mode: FleetModeSchema,
  previousMode: FleetModeSchema.optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type FleetSetModeOutput = z.infer<typeof FleetSetModeOutputSchema>;

export const uppidiFleetSetModeContract = defineContract({
  name: "uppidi-fleet.set-fleet-mode",
  description: "Set unified fleet control mode (RUN, DRAIN, HALT, STOP)",
  input: FleetSetModeInputSchema,
  output: FleetSetModeOutputSchema,
});

// Agent Rotation Policy (Issue #1019)
//
// Provider-independent rotation of the long-lived roles. Policy is declared
// here so it can live in fleet settings (hot-applied, no redeploy) and be
// layered globally -> per-role -> per-repo. The evaluator itself is in
// `server/rotation.ts`; this file only owns the shape and defaults contract.
export const RotationRoleSchema = z.enum(["orchestrator", "front-desk", "auditor", "coding-agent"]);
export type RotationRole = z.infer<typeof RotationRoleSchema>;

export const RotationRolePolicySchema = z.object({
  enabled: z.boolean().optional(),
  maxAgeMs: z.number().int().positive().optional(),
  maxTurns: z.number().int().positive().optional(),
  /** Fraction of the context window (0..1) at which rotation is triggered. */
  tokenPressure: z.number().min(0).max(1).optional(),
  /** Sliding window for repeated failures/timeouts. */
  failureWindowMs: z.number().int().positive().optional(),
  failureThreshold: z.number().int().positive().optional(),
  /** Minimum age of the previous automatic rotation before another can fire. */
  cooldownMs: z.number().int().positive().optional(),
  /**
   * A turn younger than this is shielded from automatic rotation. An older
   * mid-turn is treated as a stalled runaway and becomes rotatable (#1265).
   */
  midTurnImmunityMs: z.number().int().positive().optional(),
});
export type RotationRolePolicy = z.infer<typeof RotationRolePolicySchema>;

export const RotationPolicySchema = z.object({
  /** Global per-role overrides layered over the built-in defaults. */
  roles: z.record(z.string(), RotationRolePolicySchema).default({}),
  /** Per-repository overrides: repo key -> role -> policy. */
  byRepo: z.record(z.string(), z.record(z.string(), RotationRolePolicySchema)).default({}),
});
export type RotationPolicy = z.infer<typeof RotationPolicySchema>;

export const UppidiRotateRoleInputSchema = z.object({
  role: RotationRoleSchema,
  /** Required for orchestrator rotation; ignored for singleton roles. */
  repo: z.string().optional(),
  reason: z.string().optional(),
  /** Manual force bypasses cooldown/mid-turn but never spawns two at once. */
  force: z.boolean().optional(),
});
export type UppidiRotateRoleInput = z.infer<typeof UppidiRotateRoleInputSchema>;

export const UppidiRotateRoleOutputSchema = z.object({
  ok: z.boolean(),
  role: z.string().default(""),
  repo: z.string().optional(),
  oldAgentId: z.string().optional(),
  agentId: z.string().optional(),
  reason: z.string().optional(),
  triggers: z.array(z.string()).default([]),
  briefPath: z.string().optional(),
  errorCode: z.enum(["in_flight", "disabled", "spawn_failed", "verify_failed", "not_found", "invalid"]).optional(),
  error: z.string().optional(),
});
export type UppidiRotateRoleOutput = z.infer<typeof UppidiRotateRoleOutputSchema>;

export const uppidiRotateRoleContract = defineContract({
  name: "uppidi-fleet.rotate-role",
  description: "Rotate a long-lived role (orchestrator/front-desk) onto a fresh agent: spawn, verify, brief, archive",
  input: UppidiRotateRoleInputSchema,
  output: UppidiRotateRoleOutputSchema,
});

export const RotationRoleStatusSchema = z.object({
  role: z.string(),
  repo: z.string().nullable().default(null),
  enabled: z.boolean(),
  agentId: z.string().nullable().default(null),
  lastRotationAt: z.string().nullable().default(null),
  cooldownRemainingMs: z.number().default(0),
  inProgress: z.boolean().default(false),
  policy: RotationRolePolicySchema,
});
export type RotationRoleStatus = z.infer<typeof RotationRoleStatusSchema>;

export const UppidiRotationStatusInputSchema = z.object({
  role: RotationRoleSchema.optional(),
  repo: z.string().optional(),
});
export type UppidiRotationStatusInput = z.infer<typeof UppidiRotationStatusInputSchema>;

export const UppidiRotationStatusOutputSchema = z.object({
  ok: z.boolean(),
  statuses: z.array(RotationRoleStatusSchema).default([]),
  error: z.string().optional(),
});
export type UppidiRotationStatusOutput = z.infer<typeof UppidiRotationStatusOutputSchema>;

export const uppidiRotationStatusContract = defineContract({
  name: "uppidi-fleet.rotation-status",
  description: "Get rotation policy and guardrail state for the fleet roles",
  input: UppidiRotationStatusInputSchema,
  output: UppidiRotationStatusOutputSchema,
});

export const UppidiSetRotationPolicyInputSchema = z.object({
  role: RotationRoleSchema,
  /** When set, writes a per-repo override; otherwise the global role policy. */
  repo: z.string().optional(),
  policy: RotationRolePolicySchema,
});
export type UppidiSetRotationPolicyInput = z.infer<typeof UppidiSetRotationPolicyInputSchema>;

export const UppidiSetRotationPolicyOutputSchema = z.object({
  ok: z.boolean(),
  policy: RotationPolicySchema,
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiSetRotationPolicyOutput = z.infer<typeof UppidiSetRotationPolicyOutputSchema>;

export const uppidiSetRotationPolicyContract = defineContract({
  name: "uppidi-fleet.set-rotation-policy",
  description: "Set the global or per-repo rotation policy for a role (hot-applied)",
  input: UppidiSetRotationPolicyInputSchema,
  output: UppidiSetRotationPolicyOutputSchema,
});

/** Opt-in checkout/plugin binding for the merge-event hook (#1076). */
export const MergeEventHookSchema = z.object({
  /** Absolute or `~`-relative path to the primary checkout to fast-forward. */
  checkoutPath: z.string().min(1),
  /** Directory-installed plugin to reload after the checkout advances. */
  pluginId: z.string().min(1).optional(),
});
export type MergeEventHook = z.infer<typeof MergeEventHookSchema>;

/** Repo key (`host/owner/repo`, `owner/repo`, or a URL) -> merge-event binding. */
export const MergeEventHooksSchema = z.record(z.string(), MergeEventHookSchema);

// Uppidi Fleet Plugin Settings Contract (Issue #444, #1428)

/** Canonical fleet roles for multi-PAT identity routing (#1428). */
export const FleetRoleSchema = z.enum([
  "system",
  "front-desk",
  "orchestrator",
  "worker",
]);
export type FleetRole = z.infer<typeof FleetRoleSchema>;

export const DEFAULT_ROLE_USERNAMES: Record<FleetRole, string> = {
  system: "fleet-bot",
  "front-desk": "fleet-frontdesk",
  orchestrator: "fleet-orchestrator",
  worker: "fleet-worker",
};

export const DEFAULT_FLEET_USER = "xpufx";

export const FleetRoleAuthEntrySchema = z.object({
  username: z.string().min(1).optional(),
  token: z.string().min(1),
});
export type FleetRoleAuthEntry = z.infer<typeof FleetRoleAuthEntrySchema>;

export const FleetRoleAuthValueSchema = z.union([
  z.string(),
  FleetRoleAuthEntrySchema,
]);
export type FleetRoleAuthValue = z.infer<typeof FleetRoleAuthValueSchema>;

export const FleetAuthSettingsSchema = z.object({
  mode: z.enum(["auto", "manual"]).default("auto"),
  defaultUser: z.string().default(DEFAULT_FLEET_USER),
  defaultToken: z.string().optional(),
  roles: z.record(z.string(), FleetRoleAuthValueSchema).default({}),
});
export type FleetAuthSettings = z.infer<typeof FleetAuthSettingsSchema>;

/**
 * Available MCP injection profiles. Each profile names a server config that
 * will be injected into agent sessions via the `agent.create` lifecycle hook.
 */
export const McpInjectionProfileSchema = z.object({
  /** Unique, human-readable identifier for this profile (e.g. "serena"). */
  id: z.string(),
  /** Display name shown in the dropdown. */
  label: z.string(),
  /** Server command used by this MCP server, shown as a description hint. */
  command: z.string(),
  /** Human-readable description of what this server provides. */
  description: z.string(),
  /** stdio command to launch the MCP server. */
  mcpCommand: z.string(),
  /** stdio args array for the MCP server. */
  mcpArgs: z.array(z.string()),
  /** Whether this server is enabled by default. */
  enabled: z.boolean().default(true),
});
export type McpInjectionProfile = z.infer<typeof McpInjectionProfileSchema>;

/** Built-in Serena profile shipped with the fleet plugin. */
export const SERENA_MCP_PROFILE: McpInjectionProfile = {
  id: "serena",
  label: "Serena",
  command: "serena start-mcp-server --project-from-cwd --context ide",
  description:
    "Serena — code-aware MCP server with symbol search, file editing, and language-server integration",
  mcpCommand: "serena",
  mcpArgs: ["start-mcp-server", "--project-from-cwd", "--context", "ide"],
  enabled: true,
};

export const OrchestratorDormancySchema = z.object({
  enabled: z.boolean().default(false),
  idleMinutes: z.number().int().min(5).default(30),
  quiescentOnly: z.boolean().default(true),
});
export type OrchestratorDormancy = z.infer<typeof OrchestratorDormancySchema>;

export const OrchestratorRecordSchema = z.object({
  key: z.string(),
  agentId: z.string(),
  updatedAt: z.string().nullable().optional(),
  by: z.string().nullable().optional(),
  missCount: z.number().optional(),
  firstMissAt: z.string().nullable().optional(),
  lastSeenAt: z.string().nullable().optional(),
  stale: z.boolean().optional(),
  staleSince: z.string().nullable().optional(),
  staleReason: z.string().nullable().optional(),
  closedSweeps: z.number().optional(),
  firstClosedAt: z.string().nullable().optional(),
  isDormant: z.boolean().default(false),
  dormantAt: z.string().optional(),
});
export type OrchestratorRecord = z.infer<typeof OrchestratorRecordSchema>;

export const uppidiFleetSettingsSchema = z.object({
  hookHost: z.string().default("127.0.0.1"),
  hookPort: z.number().int().min(1).max(65535).default(8099),
  /** Authorized operator identities for human-in-the-loop gates and transition guards (#1404). */
  authorizedOperators: z.array(z.string()).default([]),
  enrolledRepos: z.array(z.string()).default([]),
  pausedRepos: z.array(z.string()).default([]),
  /** Repos where autonomous dispatch is barred entirely (#1282). */
  kanbanOnlyRepos: z.array(z.string()).default([]),
  /**
   * Pre-#984 persisted key. Still read (and merged into `pausedRepos`) so an
   * existing install keeps its paused repositories; cleared on the next write.
   */
  mutedRepos: z.array(z.string()).optional(),
  /** Agent rotation policy (#1019). Omitted means built-in defaults. */
  rotationPolicy: RotationPolicySchema.optional(),
  /** Opt-in repo -> checkout/plugin bindings for the merge-event hook (#1076). */
  mergeEventHooks: MergeEventHooksSchema.default({}),
  /**
   * MCP Injection settings (#1020).
   * Controls which MCP servers are injected into spawned agent sessions.
   */
  mcpInjection: z
    .object({
      /** Global toggle: when false, no MCP servers are injected regardless of profile selections. */
      enabled: z.boolean().default(false),
      /** Map of profile id → enabled state. Profiles not listed use their built-in default. */
      profiles: z.record(z.string(), z.boolean()).default({}),
    })
    .default({ enabled: false, profiles: {} }),
  /** Unified fleet lifecycle mode (#1034). Defaults to `RUN`. */
  mode: FleetModeSchema.default("RUN"),
  /**
   * Boot-time behaviour for the daemon when it starts (#1112).
   *
   * - `'previous-state'` — resume whatever mode was active before shutdown
   *   (the persisted mode from `RouterConfig`, falling back to settings mode).
   * - `'halt'`             — always start in HALT mode, suspending background
   *   loops and auto-provisioning until an operator resumes.
   * - `'run'`              — always start in RUN mode, overriding any
   *   previously persisted state.
   *
   * Defaults to `'previous-state'` so existing installs keep their last mode.
   */
  startModeOnBoot: z.enum(["previous-state", "halt", "run"]).default("previous-state"),
  /**
   * Per-class delivery overrides for the current mode (#1034).
   * Absent entries fall back to the defaults from `defaultEventClassPolicyByMode[mode]`.
   * Keys are validated as valid event classes; values must be valid actions.
   */
  eventClassPolicy: z
    .record(z.string(), EventClassActionSchema)
    .refine(
      (obj) => {
        for (const key of Object.keys(obj)) {
          if (!EventClassSchema.safeParse(key).success) return false;
        }
        return true;
      },
      { message: "eventClassPolicy keys must be valid event classes" },
    )
    .optional(),
  /**
   * Optional per-provider max concurrent agent limit across fleet (#1198).
   * Maps provider id (e.g. "openai", "anthropic") to an integer cap ≥ 1.
   * When a spawn target's provider reaches its configured limit, spawn fails
   * fast with errorCode `provider_concurrency_limit` instead of spawning into
   * immediate API rate-limit failures.
   */
  providerConcurrencyLimits: z
    .record(z.string(), z.number().int().min(1))
    .optional()
    .default({}),
  /**
   * Multi-PAT identity and auth routing (#1428).
   * Maps fleet roles to service account tokens and credentials with single-user collapse.
   */
  auth: FleetAuthSettingsSchema.default({
    mode: "auto",
    defaultUser: DEFAULT_FLEET_USER,
    defaultToken: "env:FORGEJO_TOKEN",
    roles: {},
  }),
  tokensByHost: z.record(z.string(), z.string()).optional(),
  forgejoToken: z.string().optional(),
  /**
   * Dormant orchestrator idle shutdown with automatic on-demand webhook respawn (#1391).
   */
  orchestratorDormancy: OrchestratorDormancySchema.default({
    enabled: false,
    idleMinutes: 30,
    quiescentOnly: true,
  }),
});
export type UppidiFleetSettings = z.infer<typeof uppidiFleetSettingsSchema>;

export const uppidiFleetSettingsContract = defineSettingsContract({
  name: "uppidi-fleet.settings",
  description: "Uppidi Fleet plugin settings",
  schema: uppidiFleetSettingsSchema,
});

/**
 * Extracts a concise workspace or worktree slug from an agent record.
 * Supports worktree paths (~/.paseo/worktrees/<id>/<slug>), cwd repo paths,
 * attributed work slugs/branches, labels, or workspace IDs.
 */
export function extractAgentWorktree(agent: {
  worktree?: string;
  cwd?: string;
  workspaceId?: string;
  labels?: Record<string, string>;
  attributedWork?: { slug?: string; branch?: string } | null;
  name?: string;
  title?: string;
}): string | undefined {
  if (agent.worktree && agent.worktree.trim()) return agent.worktree.trim();
  if (agent.labels?.["worktree"] && agent.labels["worktree"].trim()) return agent.labels["worktree"].trim();
  if (agent.labels?.["branch"] && agent.labels["branch"].trim()) return agent.labels["branch"].trim();

  if (agent.cwd) {
    const cwd = agent.cwd.trim();
    const wtMatch = cwd.match(/worktrees\/[^/]+\/([^/]+)/);
    if (wtMatch && wtMatch[1]) {
      return wtMatch[1];
    }
    const codeMatch = cwd.match(/\/code\/([^/]+)/);
    if (codeMatch && codeMatch[1]) {
      return codeMatch[1];
    }
    const parts = cwd.split("/").filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }

  if (agent.attributedWork?.slug) return agent.attributedWork.slug;
  if (agent.attributedWork?.branch) return agent.attributedWork.branch;

  if (agent.workspaceId) {
    return agent.workspaceId.length > 12 ? agent.workspaceId.slice(0, 12) : agent.workspaceId;
  }

  return undefined;
}

/** Canonical repository for an agent, keyed by Paseo workspaceId. */
export type WorkspaceProjectMap = Record<string, string>;

/** Sentinel bucket for agents with no authoritative project metadata. */
export const DEFAULT_PROJECT = "Default Project";

/**
 * Normalizes a project name to the long format (e.g. "forge.mrs.uppidi.com/xpufx-org/paseo").
 * Short-format names like "xpufx-org/paseo" are prefixed with the default Forgejo host.
 * Already-long names and non-repo sentinels pass through unchanged.
 */
export function normalizeProjectName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === DEFAULT_PROJECT) return trimmed;
  if (trimmed.includes("://") || trimmed.includes(DEFAULT_FORGEJO_HOST)) return trimmed;
  if (trimmed.startsWith("git@")) return trimmed;
  if (!trimmed.includes("/")) return trimmed;
  return `${DEFAULT_FORGEJO_HOST}/${trimmed}`;
}

/**
 * Extracts an agent's project identifier from authoritative metadata only (#530):
 *   1. An already-resolved `project` field.
 *   2. Canonical workspace mapping (`workspaceId` -> repository).
 *   3. Explicit agent labels (`repo` / `project`).
 *   4. Parent hierarchy inheritance (`parentProject`).
 * Falls back to "Default Project" when no authoritative source is available.
 *
 * Title and cwd regex heuristics are intentionally not used: they misassign
 * worktree workers and ad-hoc agents into detached ghost projects.
 *
 * Returned names are normalized to the long format (e.g. "forge.mrs.uppidi.com/xpufx-org/paseo").
 */
export function extractAgentProject(
  agent: {
    project?: string;
    labels?: Record<string, string>;
    workspaceId?: string;
    /** Accepted for call-site compatibility but intentionally not consulted (#530). */
    attributedWork?: { repo?: string } | null;
    name?: string;
    title?: string;
    cwd?: string;
  },
  parentProject?: string,
  workspaceProjectMap?: WorkspaceProjectMap
): string {
  if (agent.project && agent.project.trim() && agent.project.trim() !== DEFAULT_PROJECT) {
    return normalizeProjectName(agent.project);
  }

  // Explicit spawn labels / attributed work take precedence over generic
  // workspace -> project map lookups (#1505).
  if (agent.labels?.["repo"] && agent.labels["repo"].trim()) return normalizeProjectName(agent.labels["repo"]);
  if (agent.labels?.["project"] && agent.labels["project"].trim()) return normalizeProjectName(agent.labels["project"]);
  if (agent.attributedWork?.repo && String(agent.attributedWork.repo).trim()) {
    return normalizeProjectName(String(agent.attributedWork.repo));
  }

  if (agent.workspaceId && workspaceProjectMap) {
    const mapped = workspaceProjectMap[agent.workspaceId];
    if (mapped && mapped.trim()) return normalizeProjectName(mapped);
  }

  if (parentProject && parentProject.trim() && parentProject.trim() !== DEFAULT_PROJECT) {
    return normalizeProjectName(parentProject);
  }

  return DEFAULT_PROJECT;
}

// Fleet Tooling Contracts (Issue #738)
export const UppidiToolPropertySchema = z.object({
  type: z.string().or(z.array(z.string())),
  description: z.string().optional(),
  default: z.unknown().optional(),
  enum: z.array(z.string()).optional(),
});
export type UppidiToolProperty = z.infer<typeof UppidiToolPropertySchema>;

export const UppidiToolInputSchema = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), z.any()),
  required: z.array(z.string()).optional(),
});
export type UppidiToolInput = z.infer<typeof UppidiToolInputSchema>;

export const UppidiToolDefinitionSchema = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: UppidiToolInputSchema,
});
export type UppidiToolDefinition = z.infer<typeof UppidiToolDefinitionSchema>;

export const UppidiFleetToolListOutputSchema = z.object({
  ok: z.boolean(),
  tools: z.array(UppidiToolDefinitionSchema).default([]),
  error: z.string().optional(),
});
export type UppidiFleetToolListOutput = z.infer<typeof UppidiFleetToolListOutputSchema>;

export const uppidiFleetToolListContract = defineContract({
  name: "uppidi-fleet.tool-list",
  description: "List available fleet tools and their JSON schemas for manual execution",
  input: z.object({}),
  output: UppidiFleetToolListOutputSchema,
});

export const UppidiFleetToolExecuteInputSchema = z.object({
  toolName: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export type UppidiFleetToolExecuteInput = z.infer<typeof UppidiFleetToolExecuteInputSchema>;

export const UppidiFleetToolExecuteOutputSchema = z.object({
  ok: z.boolean(),
  output: z.string().optional(),
  isError: z.boolean().default(false),
  error: z.string().optional(),
});
export type UppidiFleetToolExecuteOutput = z.infer<typeof UppidiFleetToolExecuteOutputSchema>;

export const uppidiFleetToolExecuteContract = defineContract({
  name: "uppidi-fleet.tool-execute",
  description: "Execute a fleet tool (board check or watchdog audit) via schema arguments",
  input: UppidiFleetToolExecuteInputSchema,
  output: UppidiFleetToolExecuteOutputSchema,
});

// --- Audit Receipts & Quality RPC (platform#348 Phase A / #1172) ---

export const UppidiAuditVerdictSchema = z.enum([
  "approved",
  "changes_requested",
  "rejected_duplicate",
  "rejected_spec_flaw",
  "adhoc_bypass",
]);
export type UppidiAuditVerdict = z.infer<typeof UppidiAuditVerdictSchema>;

export const UppidiAuditTaxonomySchema = z.enum([
  "test_failure",
  "typecheck_failure",
  "runtime_boundary_leak",
  "test_isolation_leak",
  "spec_mismatch",
  "scope_creep",
  "false_positive_claim",
  "duplicate",
  "formatting_cleanliness",
]);
export type UppidiAuditTaxonomy = z.infer<typeof UppidiAuditTaxonomySchema>;

export const UppidiFleetAuditReceiptSchema = z.object({
  v: z.literal(1),
  auditId: z.string(),
  timestamp: z.string(),
  repo: z.string(),
  pr: z.number(),
  issue: z.number().nullable().optional(),
  headCommit: z.string(),
  iteration: z.number().default(1),
  actors: z.object({
    auditor: z.object({
      agentId: z.string(),
      role: z.enum(["orchestrator", "reviewer", "operator"]),
      model: z.string(),
    }),
    author: z.object({
      agentId: z.string().optional(),
      role: z.enum(["coding-agent", "worker", "orchestrator", "operator"]),
      model: z.string().optional(),
    }),
  }),
  verdict: UppidiAuditVerdictSchema,
  taxonomy: z.array(UppidiAuditTaxonomySchema).default([]),
  verification: z.object({
    workerClaimed: z.enum(["passed", "failed", "unverified"]),
    auditorVerified: z.enum(["passed", "failed", "skipped"]),
    checksRun: z.array(z.string()),
    isolatedEnv: z.boolean(),
  }),
  summary: z.string(),
});
export type UppidiFleetAuditReceipt = z.infer<typeof UppidiFleetAuditReceiptSchema>;

export const UppidiAuditRecordInputSchema = UppidiFleetAuditReceiptSchema.omit({
  v: true,
  auditId: true,
  timestamp: true,
});
export type UppidiAuditRecordInput = z.infer<typeof UppidiAuditRecordInputSchema>;

export const UppidiAuditRecordOutputSchema = z.object({
  ok: z.boolean(),
  auditId: z.string(),
  recordedAt: z.string(),
  error: z.string().optional(),
});
export type UppidiAuditRecordOutput = z.infer<typeof UppidiAuditRecordOutputSchema>;

export const uppidiAuditRecordContract = defineContract({
  name: "uppidi-fleet.record-audit",
  description: "Record a pre-flight PR audit receipt",
  input: UppidiAuditRecordInputSchema,
  output: UppidiAuditRecordOutputSchema,
});

export const UppidiAuditCheckOutputSchema = z.object({
  ok: z.boolean(),
  audited: z.boolean(),
  repo: z.string(),
  pr: z.number(),
  commit: z.string(),
  audit: z
    .object({
      auditId: z.string(),
      verdict: UppidiAuditVerdictSchema,
      timestamp: z.string(),
      iteration: z.number(),
    })
    .nullable()
    .default(null),
  error: z.string().optional(),
});
export type UppidiAuditCheckOutput = z.infer<typeof UppidiAuditCheckOutputSchema>;

export const uppidiAuditCheckContract = defineContract({
  name: "uppidi-fleet.audit-check",
  description: "Check whether an audit receipt exists for a given repo, PR and commit",
  input: z.object({
    repo: z.string(),
    pr: z.number(),
    commit: z.string(),
  }),
  output: UppidiAuditCheckOutputSchema,
});

export const UppidiAuditSummaryOutputSchema = z.object({
  ok: z.boolean(),
  totalAudits: z.number(),
  auditedMerges: z.number(),
  unauditedMerges: z.number(),
  complianceRate: z.number(),
  firstPassSuccessRate: z.number(),
  defectTaxonomyCounts: z.record(z.string(), z.number()),
  modelScorecard: z.array(
    z.object({
      model: z.string(),
      reviewsReceived: z.number(),
      firstPassApproved: z.number(),
      changesRequested: z.number(),
    }),
  ),
});
export type UppidiAuditSummaryOutput = z.infer<typeof UppidiAuditSummaryOutputSchema>;

export const uppidiAuditSummaryContract = defineContract({
  name: "uppidi-fleet.audit-summary",
  description: "Query server-projected PR audit telemetry and quality metrics",
  input: z.object({
    repo: z.string().optional(),
    since: z.string().optional(),
  }),
  output: UppidiAuditSummaryOutputSchema,
});
export type UppidiAuditSummaryInput = { repo?: string; since?: string };

// --- Front Desk Watch Surface & Console Drawer (Issue #710) ---

export const UppidiFrontDeskActivityTypeSchema = z.enum([
  "user",
  "assistant",
  "thought",
  "tool",
  "dispatch",
  "decision",
  "error",
  "heartbeat",
  "system",
]);
export type UppidiFrontDeskActivityType = z.infer<typeof UppidiFrontDeskActivityTypeSchema>;

export const UppidiFrontDeskActivityItemSchema = z.object({
  id: z.string(),
  timestamp: z.string().default(() => new Date().toISOString()),
  type: UppidiFrontDeskActivityTypeSchema,
  role: z.string(),
  title: z.string().optional(),
  text: z.string(),
  detail: z.string().optional(),
  isSignal: z.boolean().default(true),
  toolName: z.string().optional(),
  status: z.string().optional(),
});
export type UppidiFrontDeskActivityItem = z.infer<typeof UppidiFrontDeskActivityItemSchema>;

export const UppidiFrontDeskActivityInputSchema = z.object({
  agentId: z.string().optional(),
  limit: z.number().int().positive().optional(),
});
export type UppidiFrontDeskActivityInput = z.infer<typeof UppidiFrontDeskActivityInputSchema>;

export const UppidiFrontDeskActivityOutputSchema = z.object({
  ok: z.boolean(),
  agentId: z.string().nullable().default(null),
  agentTitle: z.string().optional(),
  status: z.string().optional(),
  mode: z.string().optional(),
  items: z.array(UppidiFrontDeskActivityItemSchema).default([]),
  totalCount: z.number().default(0),
  signalCount: z.number().default(0),
  rawTranscript: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiFrontDeskActivityOutput = z.infer<typeof UppidiFrontDeskActivityOutputSchema>;

export const uppidiFrontDeskActivityContract = defineContract({
  name: "uppidi-fleet.front-desk.activity",
  description: "Fetch recent messages and timeline activity for the active Front Desk agent",
  input: UppidiFrontDeskActivityInputSchema,
  output: UppidiFrontDeskActivityOutputSchema,
});

export const UppidiFrontDeskPromptInputSchema = z.object({
  agentId: z.string().optional(),
  prompt: z.string().min(1),
});
export type UppidiFrontDeskPromptInput = z.infer<typeof UppidiFrontDeskPromptInputSchema>;

export const UppidiFrontDeskPromptOutputSchema = z.object({
  ok: z.boolean(),
  agentId: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type UppidiFrontDeskPromptOutput = z.infer<typeof UppidiFrontDeskPromptOutputSchema>;

export const uppidiFrontDeskPromptContract = defineContract({
  name: "uppidi-fleet.front-desk.prompt",
  description: "Send a direct operator message/prompt to the Front Desk agent",
  input: UppidiFrontDeskPromptInputSchema,
  output: UppidiFrontDeskPromptOutputSchema,
});

// ---------------------------------------------------------------- Action Runs ---

export const ForgeActionRunConclusionSchema = z.enum([
  "success",
  "failure",
  "neutral",
  "cancelled",
  "skipped",
  "timed_out",
  "requested",
  "in_progress",
]);
export type ForgeActionRunConclusion = z.infer<typeof ForgeActionRunConclusionSchema>;

export const ForgeActionRunStatusSchema = z.enum([
  "completed",
  "in_progress",
  "queued",
  "pending",
  "waiting",
]);
export type ForgeActionRunStatus = z.infer<typeof ForgeActionRunStatusSchema>;

export const ForgeActionRunEventSchema = z.enum([
  "push",
  "issue",
  "issues",
  "pull_request",
  "pull_request_review",
  "pull_request_review_comment",
  "commit_comment",
  "workflow_dispatch",
  "schedule",
  "release",
  "fork",
  "wiki",
  "gollum",
  "check_run",
  "check_suite",
  "delete",
  "create",
  "merge_group",
]);
export type ForgeActionRunEvent = z.infer<typeof ForgeActionRunEventSchema>;

export const ForgeActionRunSchema = z.object({
  id: z.number(),
  name: z.string(),
  html_url: z.string().default(""),
  status: ForgeActionRunStatusSchema.default("completed"),
  conclusion: ForgeActionRunConclusionSchema.nullable().default(null),
  workflow_id: z.string().default(""),
  ref: z.string().default(""),
  branch: z.string().nullable().default(null),
  event: ForgeActionRunEventSchema.default("push"),
  head_commit: z.object({
    message: z.string().default(""),
    sha: z.string().default(""),
  }).default({ message: "", sha: "" }),
  created_at: z.string().default(""),
  updated_at: z.string().default(""),
  run_started_at: z.string().nullable().default(null),
  completed_at: z.string().nullable().default(null),
  user: z.object({
    login: z.string().default(""),
    avatar_url: z.string().nullable().default(null),
  }).default({ login: "", avatar_url: null }),
  repo: z.string().default(""),
  repo_url: z.string().default(""),
});
export type ForgeActionRun = z.infer<typeof ForgeActionRunSchema>;

export const ForgeActionRunsInputSchema = z.object({
  repo: z.string().optional(),
  status: z.enum(["all", "running", "failed", "succeeded"]).default("all"),
  page: z.number().int().min(1).default(1),
  limit: z.number().default(10),
});
export type ForgeActionRunsInput = z.infer<typeof ForgeActionRunsInputSchema>;

export const ForgeActionRunsOutputSchema = z.object({
  ok: z.boolean(),
  runs: z.array(ForgeActionRunSchema).default([]),
  page: z.number().default(1),
  limit: z.number().default(10),
  totalCount: z.number().optional(),
  hasMore: z.boolean().default(false),
  error: z.string().optional(),
});
export type ForgeActionRunsOutput = z.infer<typeof ForgeActionRunsOutputSchema>;

export const forgeActionRunsContract = defineContract({
  name: "uppidi-fleet.action-runs",
  description: "List recent Forgejo Actions CI/CD workflow runs, optionally scoped to a single repository",
  input: ForgeActionRunsInputSchema,
  output: ForgeActionRunsOutputSchema,
});

export const DISPATCH_COMMAND_PATTERNS = [
  /\bpaseo\s+(send|permit|create|spawn|kill|archive)\b/i,
  /\bteax\s+(pr|issue)\s+(merge|close|create|assign)\b/i,
  /\bx_comms_send\b/i,
  /\bgit\s+push\b/i,
];

export const NOISE_TOOL_NAMES = new Set([
  "read_file",
  "cat",
  "grep_search",
  "find_by_name",
  "list_dir",
  "ls",
  "ps",
  "inspect_schedule",
  "schedule_logs",
  "inspect_provider",
  "list_models",
  "list_profiles",
  "list_workspaces",
  "view_file",
]);

/**
 * Determines whether an activity item qualifies as "Signal" (operator messages,
 * agent responses, decisions, dispatches) vs "Noise" (heartbeats, repetitive read/cat/ls payloads, internal thoughts).
 */
export function isSignalActivityItem(item: UppidiFrontDeskActivityItem): boolean {
  if (typeof item.isSignal === "boolean") {
    return item.isSignal;
  }
  if (item.type === "user" || item.type === "assistant" || item.type === "dispatch" || item.type === "decision" || item.type === "error") {
    return true;
  }
  if (item.type === "heartbeat" || item.type === "thought") {
    return false;
  }
  if (item.type === "tool") {
    const lowerName = (item.toolName || "").toLowerCase();
    if (
      lowerName.includes("dispatch") ||
      lowerName.includes("send") ||
      lowerName.includes("permit") ||
      lowerName.includes("spawn") ||
      lowerName.includes("create_agent") ||
      lowerName.includes("kill_agent") ||
      lowerName.includes("archive")
    ) {
      return true;
    }
    return false;
  }
  return true;
}

/**
 * Parses raw logs or transcripts into structured activity items with signal classification.
 */
export function parseTranscriptToActivityItems(
  transcript: string,
  fallbackTimestamp?: string
): UppidiFrontDeskActivityItem[] {
  if (!transcript || !transcript.trim()) return [];
  const lines = transcript.split(/\r?\n/);
  const items: UppidiFrontDeskActivityItem[] = [];
  const baseTs = fallbackTimestamp || new Date().toISOString();

  let currentItem: Partial<UppidiFrontDeskActivityItem> | null = null;
  let counter = 0;

  function commitCurrent() {
    if (!currentItem || !currentItem.text?.trim()) return;
    const type = currentItem.type || "system";
    let isSignal = currentItem.isSignal;
    if (isSignal === undefined) {
      if (type === "user" || type === "assistant" || type === "dispatch" || type === "decision" || type === "error") {
        isSignal = true;
      } else if (type === "heartbeat" || type === "thought") {
        isSignal = false;
      } else if (type === "tool") {
        const text = currentItem.text || "";
        const toolName = currentItem.toolName || "";
        if (DISPATCH_COMMAND_PATTERNS.some((p) => p.test(text))) {
          currentItem.type = "dispatch";
          currentItem.role = "dispatch";
          isSignal = true;
        } else if (NOISE_TOOL_NAMES.has(toolName.toLowerCase())) {
          isSignal = false;
        } else {
          isSignal = false;
        }
      } else {
        isSignal = true;
      }
    }

    items.push({
      id: currentItem.id || `act-${counter++}`,
      timestamp: currentItem.timestamp || baseTs,
      type: currentItem.type || "system",
      role: currentItem.role || (type === "user" ? "operator" : type === "assistant" ? "front-desk" : type),
      title: currentItem.title,
      text: currentItem.text.trim(),
      detail: currentItem.detail,
      isSignal,
      toolName: currentItem.toolName,
      status: currentItem.status,
    });
    currentItem = null;
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const headerMatch = line.match(/^\[([A-Za-z0-9_-]+)\](?:\s+(.*))?$/);
    if (headerMatch) {
      commitCurrent();
      const tag = headerMatch[1];
      const remainder = headerMatch[2] || "";
      const lowerTag = tag.toLowerCase();

      if (lowerTag === "user") {
        const isWatchdog = remainder.startsWith("[Fleet ");
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: "user",
          role: isWatchdog ? "watchdog" : "operator",
          title: isWatchdog ? "Fleet Watchdog / Sweep" : "Operator",
          text: remainder,
          isSignal: true,
        };
      } else if (lowerTag === "assistant") {
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: "assistant",
          role: "front-desk",
          title: "Front Desk",
          text: remainder,
          isSignal: true,
        };
      } else if (lowerTag === "thought" || lowerTag === "thinking" || lowerTag === "reasoning") {
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: "thought",
          role: "front-desk",
          title: "Reasoning",
          text: remainder,
          isSignal: false,
        };
      } else if (lowerTag === "heartbeat") {
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: "heartbeat",
          role: "heartbeat",
          title: "Heartbeat",
          text: remainder,
          isSignal: false,
        };
      } else if (lowerTag === "error") {
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: "error",
          role: "error",
          title: "Error",
          text: remainder,
          isSignal: true,
        };
      } else {
        const isDispatch = DISPATCH_COMMAND_PATTERNS.some((p) => p.test(remainder));
        currentItem = {
          id: `act-${counter++}`,
          timestamp: baseTs,
          type: isDispatch ? "dispatch" : "tool",
          role: isDispatch ? "dispatch" : "tool",
          title: isDispatch ? `Dispatch (${tag})` : tag,
          text: remainder,
          toolName: tag,
          isSignal: isDispatch,
        };
      }
    } else if (currentItem) {
      currentItem.text = (currentItem.text ? `${currentItem.text}\n` : "") + line;
    } else if (line.trim()) {
      currentItem = {
        id: `act-${counter++}`,
        timestamp: baseTs,
        type: "assistant",
        role: "front-desk",
        title: "Front Desk",
        text: line,
        isSignal: true,
      };
    }
  }

  commitCurrent();
  return items;
}

// ──────────────────────────────────────────────────────────────────────────
// Playbook state machine & stage progression contracts (#1403, #1270)
// ──────────────────────────────────────────────────────────────────────────

export const CANONICAL_PLAYBOOK_STAGES = [
  "stage/spec",
  "stage/spec-audit",
  "stage/dispatch",
  "stage/code",
  "stage/review",
  "stage/merge",
  "stage/verify",
] as const;

export const PlaybookStageNameSchema = z.enum(CANONICAL_PLAYBOOK_STAGES);
export type PlaybookStageName = z.infer<typeof PlaybookStageNameSchema>;

export const StageSuccessorSchema = z.object({
  success: z.string().nullable(),
  rejection: z.string().nullable().optional(),
}).strict();
export type StageSuccessor = z.infer<typeof StageSuccessorSchema>;

export const PlaybookActorSchema = z.string().refine(
  (val) => val === "human:operator" || /^autonomous:[a-z0-9_-]+$/.test(val),
  { message: 'Actor must be "human:operator" or "autonomous:<role>"' }
);
export type PlaybookActor = z.infer<typeof PlaybookActorSchema>;

export const PlaybookStageDefinitionSchema = z.object({
  stage: PlaybookStageNameSchema,
  actor: PlaybookActorSchema,
  entry_precondition: z.string().min(1),
  exit_artifact: z.string().min(1),
  next_stage: StageSuccessorSchema,
  description: z.string().optional(),
}).strict();
export type PlaybookStageDefinition = z.infer<typeof PlaybookStageDefinitionSchema>;

export const PlaybookProfileSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  stages: z.record(PlaybookStageNameSchema, PlaybookStageDefinitionSchema),
}).strict();
export type PlaybookProfile = z.infer<typeof PlaybookProfileSchema>;

export const PlaybooksConfigSchema = z.object({
  defaultProfile: z.string().default("Medium"),
  profiles: z.record(z.string(), PlaybookProfileSchema),
}).strict();
export type PlaybooksConfig = z.infer<typeof PlaybooksConfigSchema>;

export const UppidiPlaybooksInputSchema = z.object({
  profile: z.string().optional(),
}).strict();
export type UppidiPlaybooksInput = z.infer<typeof UppidiPlaybooksInputSchema>;

export const UppidiPlaybooksOutputSchema = z.object({
  ok: z.boolean(),
  defaultProfile: z.string(),
  profiles: z.record(z.string(), PlaybookProfileSchema),
  error: z.string().optional(),
}).strict();
export type UppidiPlaybooksOutput = z.infer<typeof UppidiPlaybooksOutputSchema>;

export const uppidiPlaybooksContract = defineContract({
  name: "uppidi-fleet.playbooks",
  description: "Get playbook profiles and stage progression schemas",
  input: UppidiPlaybooksInputSchema,
  output: UppidiPlaybooksOutputSchema,
});

export const UppidiSetPlaybookInputSchema = z.object({
  profile: PlaybookProfileSchema,
  setDefault: z.boolean().optional(),
}).strict();
export type UppidiSetPlaybookInput = z.infer<typeof UppidiSetPlaybookInputSchema>;

export const UppidiSetPlaybookOutputSchema = z.object({
  ok: z.boolean(),
  message: z.string().optional(),
  error: z.string().optional(),
}).strict();
export type UppidiSetPlaybookOutput = z.infer<typeof UppidiSetPlaybookOutputSchema>;

export const uppidiSetPlaybookContract = defineContract({
  name: "uppidi-fleet.set-playbook",
  description: "Update or create a playbook profile configuration",
  input: UppidiSetPlaybookInputSchema,
  output: UppidiSetPlaybookOutputSchema,
});

export const StageTransitionDecisionSchema = z.object({
  allowed: z.boolean(),
  reason: z.string(),
  fromStage: PlaybookStageNameSchema.nullable(),
  toStage: PlaybookStageNameSchema,
  profile: z.string(),
  requiresHumanGate: z.boolean(),
  actor: z.string(),
  isOperatorAuthorized: z.boolean(),
  verifiedArtifact: z.string().nullable().optional(),
  missingArtifact: z.string().optional(),
  actionTaken: z.enum(["allowed", "rejected", "human_gated", "unauthorized"]).optional(),
}).strict();
export type StageTransitionDecision = z.infer<typeof StageTransitionDecisionSchema>;

export const UppidiEvaluateTransitionInputSchema = z.object({
  repo: z.string().min(1),
  issue: z.number().int().positive(),
  toStage: PlaybookStageNameSchema,
  fromStage: PlaybookStageNameSchema.nullable().optional(),
  actor: z.string().min(1),
  profile: z.string().optional(),
  headCommit: z.string().optional(),
  prNumber: z.number().int().positive().optional(),
}).strict();
export type UppidiEvaluateTransitionInput = z.infer<typeof UppidiEvaluateTransitionInputSchema>;

export const UppidiEvaluateTransitionOutputSchema = z.object({
  ok: z.boolean(),
  decision: StageTransitionDecisionSchema,
  error: z.string().optional(),
}).strict();
export type UppidiEvaluateTransitionOutput = z.infer<typeof UppidiEvaluateTransitionOutputSchema>;

export const uppidiEvaluateTransitionContract = defineContract({
  name: "uppidi-fleet.evaluate-transition",
  description: "Evaluate a playbook stage transition against artifact and human gate guards",
  input: UppidiEvaluateTransitionInputSchema,
  output: UppidiEvaluateTransitionOutputSchema,
});

// ──────────────────────────────────────────────────────────────────────────
// Playbook stage telemetry & metrics contracts (#1405, #1270)
// ──────────────────────────────────────────────────────────────────────────

export const PlaybookTransitionEventSchema = z.object({
  id: z.string().min(1),
  repo: z.string().min(1),
  issue: z.number().int().positive(),
  profile: z.string().min(1),
  fromStage: PlaybookStageNameSchema.nullable(),
  toStage: PlaybookStageNameSchema,
  actor: z.string().min(1),
  timestamp: z.number().int().positive(),
  durationMs: z.number().nonnegative().optional(),
  isHumanGate: z.boolean().default(false),
  gateLatencyMs: z.number().nonnegative().optional(),
  isRework: z.boolean().default(false),
}).strict();
export type PlaybookTransitionEvent = z.infer<typeof PlaybookTransitionEventSchema>;

export const PlaybookStageMetricSummarySchema = z.object({
  stage: PlaybookStageNameSchema,
  count: z.number().nonnegative().default(0),
  totalDurationMs: z.number().nonnegative().default(0),
  avgDurationMs: z.number().nonnegative().default(0),
  reworkCount: z.number().nonnegative().default(0),
  gateLatencyMs: z.number().nonnegative().default(0),
  avgGateLatencyMs: z.number().nonnegative().default(0),
}).strict();
export type PlaybookStageMetricSummary = z.infer<typeof PlaybookStageMetricSummarySchema>;

export const PlaybookProfileMetricSummarySchema = z.object({
  profile: z.string().min(1),
  totalTransitions: z.number().nonnegative().default(0),
  totalDurationMs: z.number().nonnegative().default(0),
  avgDurationMs: z.number().nonnegative().default(0),
  reworkCount: z.number().nonnegative().default(0),
  totalGateLatencyMs: z.number().nonnegative().default(0),
  avgGateLatencyMs: z.number().nonnegative().default(0),
  stages: z.record(z.string(), PlaybookStageMetricSummarySchema).default({}),
}).strict();
export type PlaybookProfileMetricSummary = z.infer<typeof PlaybookProfileMetricSummarySchema>;

export const PlaybookMetricsReportSchema = z.object({
  ok: z.boolean(),
  profiles: z.record(z.string(), PlaybookProfileMetricSummarySchema).default({}),
  eventsCount: z.number().nonnegative().default(0),
  updatedAt: z.string(),
  error: z.string().optional(),
}).strict();
export type PlaybookMetricsReport = z.infer<typeof PlaybookMetricsReportSchema>;

export const UppidiPlaybookMetricsInputSchema = z.object({
  profile: z.string().optional(),
  stage: PlaybookStageNameSchema.optional(),
}).strict();
export type UppidiPlaybookMetricsInput = z.infer<typeof UppidiPlaybookMetricsInputSchema>;

export const UppidiPlaybookMetricsOutputSchema = PlaybookMetricsReportSchema;
export type UppidiPlaybookMetricsOutput = z.infer<typeof UppidiPlaybookMetricsOutputSchema>;

export const uppidiPlaybookMetricsContract = defineContract({
  name: "uppidi-fleet.playbook-metrics",
  description: "Query playbook telemetry tracking stage duration, rework iterations, and gate latency across Light vs Medium playbooks",
  input: UppidiPlaybookMetricsInputSchema,
  output: UppidiPlaybookMetricsOutputSchema,
});

