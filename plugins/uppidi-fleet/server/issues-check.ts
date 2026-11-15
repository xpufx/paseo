// In-process port of platform `scripts/forgejo-issues-check` (#733).
//
// The Python original was the plugin's only hard runtime dependency: the board
// sweep exec'd that script from the operator's ~/bin every 15 minutes because
// it could not run in the daemon's node context. This module moves the logic
// into the plugin. `teax` remains the Forgejo transport (operator-provided,
// same as before); only the Python interpreter dependency is gone.
//
// Parity with the Python original is proved, not assumed: the ported regression
// suite (`server/issues-check.test.ts`) mirrors `forgejo-issues-check.test.py`
// fixture for fixture, and a cross-implementation comparison against the Python
// original over representative board states is recorded in
// `docs/issues-check-parity.md`. Where this module intentionally diverges, the
// divergence is marked inline and documented there.
//
// Deterministic board checker: evaluates a Forgejo issue board with a
// deterministic multi-factor priority tuple (tier, urgency, effort, age) and
// serves as Layer 1 of the Dual-Engine Orchestration Model. It identifies
// DISPATCHABLE tasks (spec/2-approved, unblocked, active state) needing zero
// operator approval, and surfaces items requiring Orchestrator Layer 2
// reasoning (deliverable pre-flight, pre-code shaping, gated checklists,
// decomposition, dependency blocking, human feedback and first-seen tickets).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";

import {
  LABEL_ALIASES,
  canonicalLabel,
} from "@xpufx/backend-tickets/shared";
import { ForgeClient, resolveForgeToken as resolveBackendForgeToken } from "@xpufx/backend-tickets/server";
import { forgejoApiGet, forgejoToken } from "./forgejo-api.js";
import type { PlaybookStageName, PlaybookProfile } from "../shared/contracts.js";
import {
  extractStageFromLabels,
  evaluatePrecondition,
  isHumanGatedStage,
  loadSavedPlaybooks,
  getPlaybookProfile,
  type ArtifactVerificationContext,
} from "./playbooks.js";

export { LABEL_ALIASES, canonicalLabel };



export const STALE_WIP_LABEL = "state/wip";
export const STALE_WIP_REMINDER_MARKER = "<!-- forgejo-issues-check:stale-wip-reminder -->";
/** Human-readable body of the stale-WIP triage notice, before the marker/footer. */
export const STALE_WIP_NOTICE_TEXT =
  "WIP has had no update past the configured timeout; returning it to orchestrator triage " +
  "to check status, ownership, and next action.";

/**
 * Build the stale-WIP triage notice. The marker stays byte-identical to the
 * external checker's so host runs, Action runs, and the router interoperate; an
 * optional envelope footer is appended for the in-router path. The marker is
 * itself the idempotency key `hasStaleWipReminder` looks for.
 */
export function staleWipNoticeBody({ envelope }: { envelope?: string | null } = {}): string {
  const footer = envelope ? `\n\n---\n${envelope}` : "";
  return `${STALE_WIP_NOTICE_TEXT}\n\n${STALE_WIP_REMINDER_MARKER}${footer}`;
}
// A stop-work or ignore directive always wins over automated recovery. Closed
// issues are not returned by getOpenIssues(), and state/done is defensive.
export const STALE_WIP_SKIP_LABELS: ReadonlySet<string> = new Set([
  "flag/stop-work",
  "flag/wont-do",
  "attention/ignore",
  "state/done",
]);

// Blocking states for autonomous coding workers. Carried over from the source
// module's surface; the checker itself reasons through the label sets below.
export const WORKER_BLOCKING_LABELS: ReadonlySet<string> = new Set([
  "state/wip",
  "state/review",
  "state/verify",
  "state/done",
  "dep/blocked",
  "upstream/blocked",
  "flag/stop-work",
  "flag/wont-do",
  "attention/orchestrator",
  "attention/frontdesk",
  "attention/user",
  "attention/ignore",
  "size/chunk",
  "linked/needs-split",
  "spec/needed",
  "spec/checklist",
]);

// --- Priority weights (lower = higher urgency) ---

export const TIER_WEIGHTS: Readonly<Record<string, number>> = {
  "priority/sos": 0,
  "priority/high": 1,
  "priority/normal": 2,
  "priority/low": 3,
  "priority/backburner": 4,
};

export const KIND_WEIGHTS: Readonly<Record<string, number>> = {
  "flag/security": 0,
  "kind/bug": 1,
  "kind/feature": 2,
  "kind/chore": 3,
  "kind/refactor": 3,
  "kind/docs": 4,
  "kind/explore": 5,
  "kind/discussion": 6,
  "kind/idea": 7,
  "kind/meta": 8,
};

export const EFFORT_WEIGHTS: Readonly<Record<string, number>> = {
  "size/cheap": 0, // Quick wins first
  "size/medium": 1,
  "size/expensive": 2,
  "size/chunk": 3,
};

export interface ForgejoIssue {
  number: number;
  title?: string;
  state?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  comments?: number;
  labels?: unknown;
  [key: string]: unknown;
}

/** Forgejo comment payload: only the fields the checker reads are typed. */
export interface ForgejoComment {
  user?: { login?: string } | null;
  body?: unknown;
  [key: string]: unknown;
}

/** [tier, urgency, effort, created_at] — lower sorts first; age is a string sort. */
export type PriorityTuple = [number, number, number, string];

export interface IssueSignature {
  updated_at: string;
  labels: string[];
  comments_count: number;
}

export interface RankedCandidate {
  number: number;
  title: string;
  labels: string[];
  priority_tuple: PriorityTuple;
  category: string;
  is_dispatchable: boolean;
  /** Present only on first-seen candidates. */
  is_new?: boolean;
  /** Present only on human-feedback candidates. */
  last_comment_by?: string;
  last_comment_snippet?: string;
  reason: string;
}

export interface StaleWipResult {
  number: number;
  reminded: boolean;
  recovered: boolean;
  dry_run: boolean;
}

export interface IssuesCheckOutcome {
  /** Python exits 1 iff any candidate was reported; 0 otherwise. */
  exitCode: 0 | 1;
  rankedCandidates: RankedCandidate[];
  staleWipRecovery: StaleWipResult[];
  /** Open issues filed under state/triage because they carried no board state. */
  stateTriage: StateTriageResult[];
  savedState: Record<string, IssueSignature>;
  /** Structured per-issue decision traces (#1415). */
  decisionTraces: DecisionTrace[];
}

// ---------------------------------------------------------------------------
// Decision tree tracing (#1415)
//
// The board sweep's candidate evaluation is a decision tree: feedback
// precedence, first-seen, SOS, lifecycle stage, then the dispatchable guards.
// These types capture that tree so a sweep can explain *why* each issue was
// classified the way it was, both in the JSON response (`decisionTraces`) and
// as a per-issue diagnostic comment.
// ---------------------------------------------------------------------------

export interface DecisionTraceGuard {
  /** Stable rule id, e.g. `hard-stop`, `dispatchable`. */
  rule: string;
  /** One-line human-readable description of the guard. */
  description: string;
  /** True when the guard's condition held. */
  matched: boolean;
  /** Labels that triggered the guard, when label-driven. */
  labels?: string[];
}

export interface DecisionTrace {
  number: number;
  title: string;
  labels: string[];
  /** Guards in evaluation order. */
  guards: DecisionTraceGuard[];
  /**
   * Top-level evaluation path: `feedback`, `new`, `actionable`, `skipped`,
   * `not-actionable`, or `unchanged`.
   */
  path: string;
  is_dispatchable: boolean;
  category: string;
  reason: string;
  /** The guard whose evaluation decided the outcome; null when undecided. */
  matched_rule: string | null;
}

/**
 * Accumulates {@link DecisionTraceGuard} entries as the decision tree is
 * evaluated, then builds the immutable trace. Passed by reference into the
 * pure classifier functions so they record guards as a side effect of their
 * normal evaluation — no decision logic is duplicated.
 */
export class DecisionTraceBuilder {
  private readonly guards: DecisionTraceGuard[] = [];
  private readonly issue: ForgejoIssue;

  constructor(issue: ForgejoIssue) {
    this.issue = issue;
  }

  /** Record one evaluated guard; returns `matched` so call sites stay readable. */
  guard(rule: string, description: string, matched: boolean, labels?: string[]): boolean {
    const entry: DecisionTraceGuard = { rule, description, matched };
    if (labels && labels.length > 0) entry.labels = [...labels];
    this.guards.push(entry);
    return matched;
  }

  build(path: string, classification: { category: string; is_dispatchable: boolean; reason: string }): DecisionTrace {
    const matchedGuards = this.guards.filter((g) => g.matched);
    const matchedRule =
      matchedGuards.length > 0
        ? matchedGuards[matchedGuards.length - 1].rule
        : this.guards.length > 0
          ? this.guards[this.guards.length - 1].rule
          : null;
    return {
      number: this.issue.number,
      title: typeof this.issue.title === "string" ? this.issue.title : "",
      labels: labelNames(this.issue).filter((label): label is string => typeof label === "string"),
      guards: [...this.guards],
      path,
      is_dispatchable: classification.is_dispatchable,
      category: classification.category,
      reason: classification.reason,
      matched_rule: matchedRule,
    };
  }
}

export type IssuesCheckRole = "orchestrator" | "worker";

/**
 * Board identities are operator-specific, so they are configuration rather than
 * literals: the published plugin must not name a person, and the PII hygiene
 * gate on the publish surface enforces that.
 *
 * `trusted` logins count as human feedback even when the body carries an agent
 * marker. `nonHuman` logins are the board owner, whose own comments are not
 * inbound feedback. Both default to empty, which reduces the rule to its
 * general form: any comment without an agent marker is human feedback, whoever
 * wrote it. That default is the intended behaviour for a public install.
 *
 * Divergence from the Python original is recorded in
 * docs/issues-check-parity.md (scenario 10): with the identities configured to
 * match, the port reproduces the original exactly.
 */
export function boardIdentityConfig(env: Record<string, string | undefined> = process.env): {
  trusted: Set<string>;
  nonHuman: Set<string>;
} {
  const parse = (value: string | undefined): Set<string> =>
    new Set(
      (value ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
    );
  return {
    trusted: parse(env.PASEO_BOARD_TRUSTED_LOGINS),
    nonHuman: parse(env.PASEO_BOARD_NON_HUMAN_LOGINS),
  };
}

/**
 * Transport failure of the issues query. Divergence from the Python original
 * (recorded in docs/issues-check-parity.md): the script treated a failing
 * `teax` call as an empty board and exited 0 silently, which is exactly the
 * silent degradation #733 removes. Here the failure propagates to the caller.
 */
export class IssuesCheckTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IssuesCheckTransportError";
  }
}

/** Label names exactly as the issue carries them; missing names stay undefined. */
function labelNames(issue: ForgejoIssue): Array<string | undefined> {
  const raw = Array.isArray(issue?.labels) ? issue.labels : [];
  return raw.map((label) => {
    const name =
      label && typeof label === "object" ? (label as { name?: unknown }).name : undefined;
    return typeof name === "string" ? canonicalLabel(name) : undefined;
  });
}

function labelSet(issue: ForgejoIssue): Set<string | undefined> {
  return new Set(labelNames(issue));
}

export function cacheFilePath(repo: string): string {
  const slug = repo.replaceAll("/", "_");
  const home = process.env.HOME ?? homedir();
  const custom = (process.env.PASEO_HOME || "").trim();
  const root = custom || join(home, ".paseo");
  return join(root, "plugin-data", "xpufx", "uppidi-fleet", "board-state", `${slug}.json`);
}

/**
 * Parse Forgejo's ISO-8601 timestamps as UTC epoch-ms; invalid timestamps are
 * safe skips. Mirrors the Python `parse_forgejo_timestamp`: a value without a
 * timezone designator is coerced to UTC rather than read as local time — the
 * reason this is not the watchdog's `parseIsoTimestamp`, which reads naive
 * strings as local time.
 */
export function parseForgejoTimestamp(value: unknown): number | null {
  if (!value || typeof value !== "string") return null;
  const normalized = value.replaceAll("Z", "+00:00");
  // JS reads a timezone-less ISO string as local time; the Python original
  // treats it as UTC (datetime without tzinfo -> replace(tzinfo=utc)).
  const hasTz = /(?:[+-]\d{2}:?\d{2}|Z)$/.test(value.trim());
  if (hasTz) {
    const parsed = Date.parse(normalized);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const parsed = Date.parse(`${normalized}T00:00:00Z`);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const parsed = Date.parse(`${normalized}Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Return a stale WIP age in milliseconds, or null when the issue must not be
 * recovered. Forgejo's issue-level `updated_at` is the canonical activity
 * timestamp: it advances for edits, comments, and board changes. This
 * intentionally treats every visible ticket update as activity; a malformed or
 * missing value is never guessed, so automation cannot reclaim an uncertain
 * ticket.
 */
export function staleWipAge(issue: ForgejoIssue, now: number): number | null {
  const labels = labelSet(issue);
  const state = issue?.state ?? null;
  if (state !== null && state !== "open") return null;
  if (!labels.has(STALE_WIP_LABEL) || [...labels].some((label) => label != null && STALE_WIP_SKIP_LABELS.has(label))) {
    return null;
  }
  const updatedAt = parseForgejoTimestamp(issue?.updated_at);
  if (updatedAt === null) return null;
  const age = now - updatedAt;
  return age >= 0 ? age : null;
}

export function hasStaleWipReminder(comments: ForgejoComment[]): boolean {
  return comments.some((comment) => String(comment?.body ?? "").includes(STALE_WIP_REMINDER_MARKER));
}

/** Run a bounded Forgejo command without interpolating issue content into a shell. */
export async function runStaleWipCommand(
  command: string[],
  inputText?: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command[0], command.slice(1), {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    // The child may exit without reading its stdin (subprocess.run's
    // communicate() swallows the BrokenPipeError; so does this).
    child.stdin?.on("error", () => {});
    child.on("error", (err) => {
      process.stderr.write(`stale WIP recovery failed: ${String(err.message ?? err)}\n`);
      resolve(false);
    });
    child.on("close", (code) => {
      if (code) {
        process.stderr.write(`stale WIP recovery failed: ${stderr.trim()}\n`);
        resolve(false);
        return;
      }
      resolve(true);
    });
    child.stdin?.end(inputText ?? "");
  });
}

/**
 * Comment once, then return stale work to orchestrator triage.
 *
 * The marker makes a partial failure safe: a later sweep skips the duplicate
 * comment and retries only the label transition. Label edits name only the two
 * workflow labels, preserving priority, kind, and every unrelated label.
 */
export async function recoverStaleWipIssue(
  io: Pick<IssuesCheckIo, "getIssueComments" | "runStaleWipCommand">,
  hostname: string,
  repo: string,
  issue: ForgejoIssue,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<StaleWipResult> {
  const number = issue.number;
  const comments = await io.getIssueComments(hostname, repo, number);
  const alreadyReminded = hasStaleWipReminder(comments);
  if (dryRun) {
    return { number, reminded: !alreadyReminded, recovered: false, dry_run: true };
  }
  if (!alreadyReminded) {
    const reminder = staleWipNoticeBody();
    const posted = await io.runStaleWipCommand(
      [
        "teax",
        "api",
        "-X",
        "POST",
        `repos/${repo}/issues/${number}/comments`,
        "--hostname",
        hostname,
        "--data",
        "@-",
      ],
      JSON.stringify({ body: reminder }),
    );
    if (!posted) {
      return { number, reminded: false, recovered: false, dry_run: false };
    }
  }
  const recovered = await io.runStaleWipCommand([
    "teax",
    "issue",
    "edit",
    String(number),
    "--hostname",
    hostname,
    "-R",
    repo,
    "--add-label",
    "attention/orchestrator",
    "--remove-label",
    STALE_WIP_LABEL,
  ]);
  return { number, reminded: !alreadyReminded, recovered, dry_run: false };
}

/** Recover open WIP tickets whose canonical activity timestamp exceeds the threshold. */
export async function sweepStaleWipIssues(
  io: Pick<IssuesCheckIo, "getIssueComments" | "runStaleWipCommand">,
  hostname: string,
  repo: string,
  issues: ForgejoIssue[],
  thresholdHours: number,
  { now, dryRun = false }: { now?: number; dryRun?: boolean } = {},
): Promise<StaleWipResult[]> {
  const nowMs = now ?? Date.now();
  const thresholdSeconds = thresholdHours * 60 * 60;
  const results: StaleWipResult[] = [];
  for (const issue of issues) {
    const age = staleWipAge(issue, nowMs);
    if (age !== null && age / 1000 >= thresholdSeconds) {
      results.push(await recoverStaleWipIssue(io, hostname, repo, issue, { dryRun }));
    }
  }
  return results;
}

/** Canonical prefix of every board state-machine label. */
export const STATE_LABEL_PREFIX = "state/";
/** Backlog column applied to open tickets that never received a board state. */
export const TRIAGE_STATE_LABEL = "state/triage";

/** True when the issue already carries at least one `state/*` label (canonical or legacy). */
export function hasStateLabel(labelSet: Set<string | undefined>): boolean {
  for (const label of labelSet) {
    if (typeof label === "string" && label.startsWith(STATE_LABEL_PREFIX)) return true;
  }
  return false;
}

/**
 * True for an open issue with no board state at all. Those tickets never entered
 * the state machine, so the sweep files them under `state/triage` before Layer 1
 * ranking sees them. Closed issues are ignored defensively.
 */
export function needsStateTriage(issue: ForgejoIssue): boolean {
  const state = issue?.state ?? null;
  if (state !== null && state !== "open") return false;
  return !hasStateLabel(labelSet(issue));
}

export interface StateTriageResult {
  number: number;
  /** True when the issue was (or, on a dry run, would be) filed under state/triage. */
  filed: boolean;
  dry_run: boolean;
}

/**
 * File a state-less open issue under `state/triage`. Only the one label is
 * added, preserving priority, kind, attention, and every unrelated label.
 */
export async function normalizeStatelessIssue(
  io: Pick<IssuesCheckIo, "runStaleWipCommand"> & {
    addIssueLabel?: (hostname: string, repo: string, issueNumber: number, label: string) => Promise<boolean>;
  },
  hostname: string,
  repo: string,
  issue: ForgejoIssue,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<StateTriageResult> {
  const number = issue.number;
  if (dryRun) return { number, filed: true, dry_run: true };
  if (typeof io.addIssueLabel === "function") {
    const filed = await io.addIssueLabel(hostname, repo, number, TRIAGE_STATE_LABEL);
    return { number, filed, dry_run: false };
  }
  const token = await resolveIssuesCheckToken(hostname);
  const client = new ForgeClient({ host: hostname, token: token ?? undefined });
  const result = await client.setLabels(repo, number, [TRIAGE_STATE_LABEL], []);
  return { number, filed: result !== null, dry_run: false };
}

/** File every open issue that carries no `state/*` label under `state/triage`. */
export async function sweepStatelessIssues(
  io: Pick<IssuesCheckIo, "runStaleWipCommand"> & {
    addIssueLabel?: (hostname: string, repo: string, issueNumber: number, label: string) => Promise<boolean>;
  },
  hostname: string,
  repo: string,
  issues: ForgejoIssue[],
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<StateTriageResult[]> {
  const results: StateTriageResult[] = [];
  for (const issue of issues) {
    if (needsStateTriage(issue)) {
      results.push(await normalizeStatelessIssue(io, hostname, repo, issue, { dryRun }));
    }
  }
  return results;
}

export function calculatePriorityTuple(issue: ForgejoIssue, isFeedbackDelta = false): PriorityTuple {
  const labels = labelSet(issue);

  // 1. Tier
  let tier: number;
  if (isFeedbackDelta) {
    tier = -1; // Human feedback preempts everything, including normal SOS
  } else {
    tier = 2; // default normal
    for (const label of labels) {
      if (label != null && Object.hasOwn(TIER_WEIGHTS, label)) tier = Math.min(tier, TIER_WEIGHTS[label]);
    }
  }

  // 2. Urgency (kind)
  let urgency = 5;
  for (const label of labels) {
    if (label != null && Object.hasOwn(KIND_WEIGHTS, label)) urgency = Math.min(urgency, KIND_WEIGHTS[label]);
  }

  // 3. Effort — the source assigns (not min), so the last matching label wins.
  let effort = 1; // default medium
  for (const label of labels) {
    if (label != null && Object.hasOwn(EFFORT_WEIGHTS, label)) effort = EFFORT_WEIGHTS[label];
  }

  // 4. Age (created_at ISO string sorts lexicographically)
  const createdAt = issue?.created_at ?? "";

  return [tier, urgency, effort, createdAt];
}

export function isDispatchableCandidate(labelSet: Set<string>, trace?: DecisionTraceBuilder): boolean {
  // Hard stop or ignore flags
  const hardStopLabels = ["flag/stop-work", "flag/wont-do", "attention/ignore", "state/done"];
  const hardStop = setIntersects(labelSet, hardStopLabels);
  trace?.guard("hard-stop", "Hard stop or ignore flags", hardStop, hardStopLabels.filter((l) => labelSet.has(l)));
  if (hardStop) {
    return false;
  }
  // Non-actionable kinds: discussion and ideas are not coding tasks
  const nonActionableKinds = ["kind/discussion", "kind/idea"].filter((l) => labelSet.has(l));
  trace?.guard("non-actionable-kind", "Non-actionable kinds (discussion, idea)", nonActionableKinds.length > 0, nonActionableKinds);
  if (nonActionableKinds.length > 0) return false;
  // Unshaped triage tickets without a spec/approved or spec/checklist are not dispatchable
  const unshapedTriage = labelSet.has("state/triage") && !labelSet.has("spec/approved") && !labelSet.has("spec/checklist");
  trace?.guard("unshaped-triage", "Unshaped state/triage without spec/approved or spec/checklist", unshapedTriage, unshapedTriage ? ["state/triage"] : undefined);
  if (unshapedTriage) return false;
  // Gated on human attention: orchestrator or front-desk hand-off
  const humanAttention = ["attention/user", "attention/orchestrator", "attention/frontdesk"].filter((l) => labelSet.has(l));
  trace?.guard("human-attention", "Gated on human attention (user/orchestrator/frontdesk)", humanAttention.length > 0, humanAttention);
  if (humanAttention.length > 0) return false;
  // Dependency or upstream blocked
  const depBlocked = ["dep/blocked", "upstream/blocked"].filter((l) => labelSet.has(l));
  trace?.guard("dependency-blocked", "Dependency or upstream blocked", depBlocked.length > 0, depBlocked);
  if (depBlocked.length > 0) return false;
  // Oversized or needs splitting
  const oversized = ["size/chunk", "linked/needs-split"].filter((l) => labelSet.has(l));
  trace?.guard("oversized", "Oversized or needs splitting", oversized.length > 0, oversized);
  if (oversized.length > 0) return false;
  // Pre-code shaping
  const specNeeded = labelSet.has("spec/needed");
  trace?.guard("pre-code-shaping", "Pre-code shaping required (spec/needed)", specNeeded, specNeeded ? ["spec/needed"] : undefined);
  if (specNeeded) return false;
  // Active WIP (worker already assigned and actively executing)
  const activeWip = labelSet.has("state/wip");
  trace?.guard("active-wip", "Active WIP (worker executing)", activeWip, activeWip ? ["state/wip"] : undefined);
  if (activeWip) return false;
  // Deliverable review stage (pending orchestrator PR pre-flight audit)
  const inReview = labelSet.has("state/review");
  trace?.guard("deliverable-review", "Deliverable review stage (state/review)", inReview, inReview ? ["state/review"] : undefined);
  if (inReview) return false;

  // state/verify is only non-dispatchable when no attention/* signal overrides it.
  // When attention/agent is attached the operator has explicitly handed the ticket
  // to an agent — that driving signal trumps the lifecycle stage and lets a worker
  // pick it up for verification work.
  const verifyGated = labelSet.has("state/verify") && !labelSet.has("attention/agent");
  trace?.guard("state-verify", "state/verify without attention/agent", verifyGated, verifyGated ? ["state/verify"] : undefined);
  if (verifyGated) return false;

  // Natural autonomous dispatch: Open tickets without user blockers or hard stops
  trace?.guard("dispatchable", "Natural autonomous dispatch (no blockers)", true);
  return true;
}

function setIntersects(set: Set<string>, labels: readonly string[]): boolean {
  return labels.some((label) => set.has(label));
}

export interface FeedbackInfo {
  author?: string;
  snippet?: string;
}

export function classifyCandidate(
  issue: ForgejoIssue,
  labelSet: Set<string>,
  { isNew = false, isFeedback = false, feedbackInfo = null, trace, repo, profile: profileOption, stageContext }: {
    isNew?: boolean;
    isFeedback?: boolean;
    feedbackInfo?: FeedbackInfo | null;
    trace?: DecisionTraceBuilder;
    repo?: string;
    profile?: string;
    stageContext?: ArtifactVerificationContext;
  } = {},
): { category: string; is_dispatchable: boolean; reason: string } {
  if (isFeedback) {
    trace?.guard("feedback-precedence", "Universal human feedback precedence rule", true);
    const author = feedbackInfo?.author ?? "operator";

    const snip = feedbackInfo?.snippet ?? "";
    return {
      category: "feedback",
      is_dispatchable: false,
      reason: `New human feedback from @${author} (Precedence Rule): '${snip}...'`,
    };
  }

  if (isNew) {
    const userAttention = setIntersects(labelSet, ["attention/user"]);
    trace?.guard("new-user-attention", "New issue with attention/user", userAttention, userAttention ? ["attention/user"] : undefined);
    if (userAttention) {
      return {
        category: "user_attention",
        is_dispatchable: false,
        reason: "[NEW ISSUE - USER ATTENTION REQUIRED] Newly filed issue requires operator input or decision",
      };
    }
    trace?.guard("new-first-seen", "New issue first-seen (requires ingestion)", true);
    return {
      category: "new_unseen",
      is_dispatchable: false,
      reason: "[NEW ISSUE FIRST-SEEN] Requires First-Look Ingestion: taxonomy classification, format check, and shaping checklist",
    };
  }

  if (labelSet.has("priority/sos")) {
    trace?.guard("sos", "SOS priority (preempt all work)", true);
    if (setIntersects(labelSet, ["flag/stop-work", "flag/wont-do", "attention/ignore", "state/done"])) {
      trace?.guard("hard-stop", "Hard stop or ignore flags (overrides SOS)", true);
      return {
        category: "ignored",
        is_dispatchable: false,
        reason: "Hard stop or ignore flag (priority/sos overridden by stop-work)",
      };
    }
    const isDisp = isDispatchableCandidate(labelSet, trace);
    if (labelSet.has("state/review")) {
      trace?.guard("sos-state-review", "SOS deliverable in state/review", true);
      return {
        category: "sos",
        is_dispatchable: false,
        reason: "Preempt all work (SOS deliverable completed; pre-flight PR audit required)",
      };
    }
    if (labelSet.has("state/verify")) {
      trace?.guard("sos-state-verify", "SOS deliverable in state/verify", true);
      return {
        category: "sos",
        is_dispatchable: false,
        reason: labelSet.has("attention/orchestrator")
          ? "Preempt all work (SOS deliverable in state/verify; Orchestrator triage required)"
          : "Preempt all work (SOS deliverable merged; awaiting operator verification)",
      };
    }
    trace?.guard("sos-dispatch", "SOS dispatchable decision", isDisp);
    return {
      category: "sos",
      is_dispatchable: isDisp,
      reason: isDisp
        ? "Preempt all work (SOS - Immediate autonomous dispatch)"
        : "Preempt all work (SOS - Orchestrator triage)",
    };
  }

  // Hard stop or ignore flags
  const hardStopLabels = ["flag/stop-work", "flag/wont-do", "attention/ignore", "state/done"];
  const hardStop = setIntersects(labelSet, hardStopLabels);
  if (hardStop) {
    const matched = hardStopLabels.filter((l) => labelSet.has(l));
    trace?.guard("hard-stop", "Hard stop or ignore flags", true, matched);
    return {
      category: "ignored",
      is_dispatchable: false,
      reason: `Hard stop or ignore flag: ${matched.join(", ")}`,
    };
  }

  // Dependency blocked
  const depBlocked = ["dep/blocked", "upstream/blocked"].filter((l) => labelSet.has(l));
  trace?.guard("dependency-blocked", "Blocked on dependency / upstream", depBlocked.length > 0, depBlocked);
  if (depBlocked.length > 0) {
    return {
      category: "blocked",
      is_dispatchable: false,
      reason: "Blocked on dependency / upstream: Orchestrator must evaluate unblock status",
    };
  }

  // Deliverable verification (state/verify)
  if (labelSet.has("state/verify")) {
    if (labelSet.has("attention/agent") && !setIntersects(labelSet, ["dep/blocked", "upstream/blocked"])) {
      trace?.guard("verify-agent-dispatch", "state/verify assigned to agent", true, ["state/verify", "attention/agent"]);
      return {
        category: "dispatchable",
        is_dispatchable: true,
        reason: "Deliverable verification assigned to agent (unblocked, ready for autonomous execution)",
      };
    }
    if (labelSet.has("attention/orchestrator")) {
      trace?.guard("verify-orchestrator-followup", "state/verify follow-up directed to Orchestrator", true, ["state/verify", "attention/orchestrator"]);
      return {
        category: "orchestrator_triage",
        is_dispatchable: false,
        reason: "Requires Orchestrator triage / investigation (state/verify follow-up directed by operator)",
      };
    }
    trace?.guard("operator-verify", "Merged deliverable awaiting operator verification", true, ["state/verify"]);
    return {
      category: "verification",
      is_dispatchable: false,
      reason: "Merged deliverable: awaiting human operator acceptance / live verification",
    };
  }

  // User attention needed
  const userAttention = setIntersects(labelSet, ["attention/user"]);
  trace?.guard("user-attention", "Requires user attention", userAttention, userAttention ? ["attention/user"] : undefined);
  if (userAttention) {
    return {
      category: "user_attention",
      is_dispatchable: false,
      reason: "Requires user attention / operator input or decision (attention/user)",
    };
  }

  // Active WIP
  if (labelSet.has("state/wip")) {
    trace?.guard("in-progress", "Active work in progress (state/wip)", true, ["state/wip"]);
    return {
      category: "wip",
      is_dispatchable: false,
      reason: "Work in progress by worker",
    };
  }

  // Deliverable PR review
  if (labelSet.has("state/review")) {
    trace?.guard("deliverable-review", "Deliverable PR review (state/review)", true, ["state/review"]);
    return {
      category: "review",
      is_dispatchable: false,
      reason: "Deliverable complete: worker completed implementation; Orchestrator pre-flight hygiene audit required",
    };
  }

  // Decomposition
  const decomposition = ["size/chunk", "linked/needs-split"].filter((l) => labelSet.has(l));
  trace?.guard("decomposition", "Decomposition required", decomposition.length > 0, decomposition);
  if (decomposition.length > 0) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Decomposition required: Orchestrator must chunk or split across domain boundaries",
    };
  }

  // Pre-code shaping
  const specNeeded = labelSet.has("spec/needed");
  trace?.guard("pre-code-shaping", "Pre-code shaping required (spec/needed)", specNeeded, specNeeded ? ["spec/needed"] : undefined);
  if (specNeeded) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Pre-code shaping required: Orchestrator must formulate specification & checklist (spec/needed)",
    };
  }

  // Orchestrator explicit triage. Evaluated before the dispatchable fallthrough:
  // an attention/orchestrator ticket is Layer 2 work even when nothing else blocks it.
  const orch = labelSet.has("attention/orchestrator");
  trace?.guard("orchestrator-triage", "Orchestrator explicit triage", orch, orch ? ["attention/orchestrator"] : undefined);
  if (orch) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Requires Orchestrator triage / investigation",
    };
  }

  // Front-desk hand-off: the front desk owns routing, not a coding worker.
  const frontdesk = labelSet.has("attention/frontdesk");
  trace?.guard("frontdesk-handoff", "Front-desk hand-off", frontdesk, frontdesk ? ["attention/frontdesk"] : undefined);
  if (frontdesk) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Requires Front Desk routing / triage",
    };
  }

  // Non-actionable kinds: discussion and ideas are not coding tasks
  const nonActionableKinds = ["kind/discussion", "kind/idea"].filter((l) => labelSet.has(l));
  trace?.guard("non-actionable-kind", "Non-actionable kinds (discussion, idea)", nonActionableKinds.length > 0, nonActionableKinds);
  if (nonActionableKinds.length > 0) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Non-actionable kind (discussion / idea) requires triage",
    };
  }

  // Unshaped triage tickets without a spec/approved or spec/checklist are not dispatchable
  const unshapedTriage = labelSet.has("state/triage") && !labelSet.has("spec/approved") && !labelSet.has("spec/checklist");
  trace?.guard("unshaped-triage", "Unshaped state/triage without spec/approved or spec/checklist", unshapedTriage, unshapedTriage ? ["state/triage"] : undefined);
  if (unshapedTriage) {
    return {
      category: "orchestrator_triage",
      is_dispatchable: false,
      reason: "Unshaped state/triage ticket requires specification / checklist",
    };
  }

  // Playbook stage state machine evaluation (#1405)
  const issueStage = extractStageFromLabels(labelNames(issue).filter((l): l is string => typeof l === "string"));
  if (issueStage) {
    const profileName = labelSet.has("playbook/light") || labelSet.has("profile/light")
      ? "Light"
      : (profileOption ?? "Medium");
    let profile: PlaybookProfile;
    try {
      profile = getPlaybookProfile(profileName, loadSavedPlaybooks());
    } catch {
      profile = getPlaybookProfile("Medium");
    }
    const stageDef = profile.stages[issueStage];
    if (stageDef) {
      if (isHumanGatedStage(stageDef)) {
        trace?.guard("human-gate-stage", `Stage ${issueStage} is human-gated (${stageDef.actor})`, true, [issueStage]);
        return {
          category: "user_attention",
          is_dispatchable: false,
          reason: `Playbook stage ${issueStage} is human-gated (${stageDef.actor}) awaiting operator action (attention/user)`,
        };
      }
      const context: ArtifactVerificationContext = stageContext ?? {
        repo: repo ?? "",
        issueNumber: issue.number,
        issueBody: typeof issue.body === "string" ? issue.body : undefined,
        labels: Array.from(labelSet),
      };
      const precon = evaluatePrecondition(issueStage, context, profile);
      trace?.guard("stage-precondition", `Precondition '${stageDef.entry_precondition}' for ${issueStage}`, precon.satisfied, [issueStage]);
      if (precon.satisfied) {
        if (labelSet.has("state/wip")) {
          trace?.guard("active-wip", `Active WIP in ${issueStage}`, true, ["state/wip"]);
          return {
            category: "wip",
            is_dispatchable: false,
            reason: `Playbook stage ${issueStage} in progress (active WIP)`,
          };
        }
        return {
          category: "dispatchable",
          is_dispatchable: true,
          reason: `Playbook stage ${issueStage} dispatchable: precondition '${stageDef.entry_precondition}' satisfied (ready for ${stageDef.actor})`,
        };
      } else {
        return {
          category: "precondition_pending",
          is_dispatchable: false,
          reason: `Playbook stage ${issueStage} waiting for precondition '${stageDef.entry_precondition}' (${precon.detail ?? "unverified"})`,
        };
      }
    }
  }

  // Fully dispatchable worker task
  if (isDispatchableCandidate(labelSet, trace)) {
    const target = labelNames(issue).find((label) => typeof label === "string" && label.startsWith("target/"));
    const targetStr = target ? ` [${target}]` : "";
    return {
      category: "dispatchable",
      is_dispatchable: true,
      reason: `Dispatchable task${targetStr} (unblocked, ready for autonomous execution)`,
    };
  }

  trace?.guard("actionable-fallthrough", "Actionable task (orchestrator triage fallthrough)", true);
  return {
    category: "orchestrator_triage",
    is_dispatchable: false,
    reason: "Actionable task",
  };
}

export type DispatchCategory =
  | "dispatchable"
  | "orchestrator_triage"
  | "user_attention"
  | "blocked"
  | "review"
  | "wip"
  | "verification"
  | "ignored";

export type AlertDestination = "Front Desk" | "Orchestrator" | "silent";

/**
 * Resolve alert destination from classification category and label set according to
 * the declarative dispatchability matrix (#1414).
 */
export function resolveAlertDestination(category: string, labelSet: Set<string>): AlertDestination {
  if (category === "ignored" || category === "wip" || category === "dispatchable") {
    return "silent";
  }
  if (labelSet.has("attention/frontdesk")) {
    return "Front Desk";
  }
  if (
    category === "user_attention" ||
    category === "blocked" ||
    category === "review" ||
    category === "verification" ||
    category === "orchestrator_triage"
  ) {
    return "Orchestrator";
  }
  if (category === "sos") {
    return labelSet.has("attention/frontdesk") ? "Front Desk" : "Orchestrator";
  }
  return "silent";
}

export function isActionable(labelSet: Set<string>, role: IssuesCheckRole = "orchestrator"): boolean {
  // SOS trumps all blockers except hard stop-work
  if (labelSet.has("priority/sos")) {
    if (labelSet.has("flag/stop-work") || labelSet.has("flag/wont-do")) return false;
    return true;
  }

  // General suppressors for everyone
  if (setIntersects(labelSet, ["flag/stop-work", "flag/wont-do", "attention/ignore"])) {
    return false;
  }
  if (labelSet.has("state/done")) return false;

  // Playbook stages are actionable for orchestrator and for workers when dispatchable (#1405)
  const stage = extractStageFromLabels(Array.from(labelSet));
  if (stage) {
    if (role === "worker") {
      if (labelSet.has("attention/agent")) return true;
      return isDispatchableCandidate(labelSet);
    }
    return true;
  }


  if (role === "worker") {
    // Workers can ONLY pick up dispatchable tasks.
    // Exception: attention/agent is the operator's explicit hand-off signal that
    // trumps all lifecycle-stage blockers (including state/verify), letting a
    // worker act on the ticket despite its stage.
    if (labelSet.has("attention/agent")) return true;
    return isDispatchableCandidate(labelSet);
  }

  // Orchestrator role
  if (setIntersects(labelSet, ["attention/user"])) {
    return true; // Orchestrator watches user-attention items to notify the operator
  }
  if (labelSet.has("attention/orchestrator")) return true;
  if (labelSet.has("attention/frontdesk")) return true;
  if (labelSet.has("size/chunk") || labelSet.has("linked/needs-split")) return true; // Orchestrator action needed to chunk/split
  if (labelSet.has("spec/needed") || labelSet.has("spec/checklist")) return true; // Shaping / gate tracking
  if (labelSet.has("state/verify") || labelSet.has("state/review")) return true; // Deliverable pre-flight verification
  if (labelSet.has("dep/blocked") || labelSet.has("upstream/blocked")) return true; // Dependency monitoring
  if (labelSet.has("attention/agent")) return true;
  if (labelSet.has("spec/approved")) return true;
  if (isDispatchableCandidate(labelSet)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// IO layer
// ---------------------------------------------------------------------------

export type OpenIssuesResult =
  | { ok: true; issues: ForgejoIssue[] }
  | { ok: false; error: string };

export interface IssuesCheckIo {
  getOpenIssues(hostname: string, repo: string): Promise<OpenIssuesResult>;
  getLatestComments(hostname: string, repo: string, issueNumber: number, count?: number): Promise<ForgejoComment[]>;
  getIssueComments(hostname: string, repo: string, issueNumber: number): Promise<ForgejoComment[]>;
  runStaleWipCommand(command: string[], inputText?: string): Promise<boolean>;
  loadCache(repo: string): Promise<Record<string, IssueSignature>>;
  saveCache(state: Record<string, IssueSignature>, repo: string): Promise<void>;
  addIssueLabel?(hostname: string, repo: string, issueNumber: number, label: string): Promise<boolean>;
}

/** One teax invocation; mirrors the Python `run_cmd` contract (stdout only). */
function teaxRun(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("teax", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      resolve({ code: 127, stdout: "", stderr: String(err.message ?? err) });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

function parseJsonList<T>(stdout: string): T[] | null {
  try {
    const data = JSON.parse(stdout);
    return Array.isArray(data) ? (data as T[]) : null;
  } catch {
    return null;
  }
}

export type TeaxRunner = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/**
 * Default IO: `teax` as the Forgejo transport and `~/.cache` for board state —
 * the same plumbing the Python original used, minus the Python interpreter.
 * Unlike the original, a failing issues query is an error, not an empty board:
 * that conflation was the silent degradation #733 removes.
 */
async function resolveIssuesCheckToken(hostname: string): Promise<string | null> {
  let pluginToken: string | null = null;
  try {
    const token = await forgejoToken(hostname);
    if (token && token.trim()) pluginToken = token.trim();
  } catch {
    // fall through
  }
  let backendToken: string | undefined;
  try {
    backendToken = await resolveBackendForgeToken(hostname);
  } catch {
    // fall through
  }
  if (pluginToken) return pluginToken;
  if (backendToken && backendToken.trim()) return backendToken.trim();
  const envToken = (process.env.FORGEJO_TOKEN ?? "").trim();
  return envToken || null;
}

/**
 * Default IO: direct Forgejo HTTP API transport (no `teax` subprocess) for
 * open issues and issue comments, plus `~/.cache` for board state.
 *
 * A failing issues query is an error, not an empty board: that conflation was
 * the silent degradation #733 removes.
 *
 * Backwards-compatible with the legacy `TeaxRunner` injection seam: when a
 * runner function is supplied it is used as before (teax transport), so older
 * callers and tests keep working. New callers omit it and get the fetch path.
 */
export function createDefaultIssuesCheckIo(runner?: TeaxRunner): IssuesCheckIo {
  const useTeax = typeof runner === "function" || Boolean(process.env.UPPIDI_FLEET_TEST_TEAX);
  const effectiveRunner = typeof runner === "function" ? runner : teaxRun;
  if (useTeax) {
    // Legacy teax transport (kept for backwards compatibility and test harnesses).
    return {
      async getOpenIssues(hostname, repo) {
        const allIssues: ForgejoIssue[] = [];
        const limit = 50;
        const maxPages = 20;

        for (let page = 1; page <= maxPages; page++) {
          const res = await effectiveRunner([
            "api",
            `repos/${repo}/issues?state=open&sort=updated&order=desc&limit=${limit}&page=${page}`,
            "--hostname",
            hostname,
          ]);
          if (res.code !== 0) {
            return {
              ok: false,
              error: `teax issues query failed on page ${page} (rc=${res.code}): ${res.stderr.trim() || "no output"}`,
            };
          }
          const out = res.stdout.trim();
          if (!out) break;
          const pageIssues = parseJsonList<ForgejoIssue>(out);
          if (!pageIssues) {
            return { ok: false, error: `teax issues query returned non-list output on page ${page}` };
          }
          if (pageIssues.length === 0) break;
          allIssues.push(...pageIssues);
          if (pageIssues.length < limit) break;
        }

        return { ok: true, issues: allIssues };
      },

      async getLatestComments(hostname, repo, issueNumber, count = 3) {
        const res = await effectiveRunner(["api", `repos/${repo}/issues/${issueNumber}/comments`, "--hostname", hostname]);
        if (res.code !== 0) return [];
        const out = res.stdout.trim();
        if (!out) return [];
        const data = parseJsonList<ForgejoComment>(out);
        return data ? data.slice(-count) : [];
      },

      async getIssueComments(hostname, repo, issueNumber) {
        const res = await effectiveRunner(["api", `repos/${repo}/issues/${issueNumber}/comments`, "--hostname", hostname]);
        if (res.code !== 0) return [];
        const out = res.stdout.trim();
        if (!out) return [];
        return parseJsonList<ForgejoComment>(out) ?? [];
      },

      async addIssueLabel(hostname, repo, issueNumber, label) {
        const token = await resolveIssuesCheckToken(hostname);
        const client = new ForgeClient({ host: hostname, token: token ?? undefined });
        const result = await client.setLabels(repo, issueNumber, [label], []);
        return result !== null;
      },

      runStaleWipCommand,

      async loadCache(repo) {
        const file = cacheFilePath(repo);
        if (!existsSync(file)) return {};
        try {
          return JSON.parse(readFileSync(file, "utf8"));
        } catch {
          return {};
        }
      },

      async saveCache(state, repo) {
        const file = cacheFilePath(repo);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(state, null, 2));
      },
    };
  }

  // Fetch transport.
  return {
    async getOpenIssues(hostname, repo) {
      const allIssues: ForgejoIssue[] = [];
      const limit = 50;
      const maxPages = 20;
      const token = await resolveIssuesCheckToken(hostname);

      for (let page = 1; page <= maxPages; page++) {
        const path = `/api/v1/repos/${repo}/issues?state=open&sort=updated&order=desc&limit=${limit}&page=${page}`;
        const res = await forgejoApiGet<ForgejoIssue[]>(path, { host: hostname, token });
        if (res.outcome !== "ok") {
          return {
            ok: false,
            error: `issues query failed on page ${page}: ${res.error}`,
          };
        }
        const pageIssues = Array.isArray(res.data) ? res.data : null;
        if (!pageIssues) {
          return { ok: false, error: `issues query returned non-list output on page ${page}` };
        }
        if (pageIssues.length === 0) break;
        allIssues.push(...pageIssues);
        if (pageIssues.length < limit) break;
      }

      return { ok: true, issues: allIssues };
    },

    async getLatestComments(hostname, repo, issueNumber, count = 3) {
      const token = await resolveIssuesCheckToken(hostname);
      const path = `/api/v1/repos/${repo}/issues/${issueNumber}/comments`;
      const res = await forgejoApiGet<ForgejoComment[]>(path, { host: hostname, token });
      if (res.outcome !== "ok") return [];
      const data = Array.isArray(res.data) ? res.data : null;
      if (!data) return [];
      return data.slice(-count);
    },

    async getIssueComments(hostname, repo, issueNumber) {
      const token = await resolveIssuesCheckToken(hostname);
      const path = `/api/v1/repos/${repo}/issues/${issueNumber}/comments`;
      const res = await forgejoApiGet<ForgejoComment[]>(path, { host: hostname, token });
      if (res.outcome !== "ok") return [];
      const data = Array.isArray(res.data) ? res.data : null;
      return data ?? [];
    },

    async addIssueLabel(hostname, repo, issueNumber, label) {
      const token = await resolveIssuesCheckToken(hostname);
      const client = new ForgeClient({ host: hostname, token: token ?? undefined });
      const result = await client.setLabels(repo, issueNumber, [label], []);
      return result !== null;
    },

    runStaleWipCommand,

    async loadCache(repo) {
      const file = cacheFilePath(repo);
      if (!existsSync(file)) return {};
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return {};
      }
    },

    async saveCache(state, repo) {
      const file = cacheFilePath(repo);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(state, null, 2));
    },
  };
}

// ---------------------------------------------------------------------------
// Main entry (port of the script's main())
// ---------------------------------------------------------------------------

export interface IssuesCheckOptions {
  hostname?: string;
  repo?: string;
  force?: boolean;
  all?: boolean;
  role?: IssuesCheckRole;
  /** Return open state/1-wip issues with no update for this many hours to orchestrator triage. */
  staleWipHours?: number;
  /**
   * Whether to run the stale-WIP recovery sweep for open `state/1-wip` tickets.
   * `HookRouter.runBoardCheck` delegates to this sweep directly when
   * `staleWipSweepEnabled` is true (defaulting to enabled outside test mode).
   * Defaults to true.
   */
  sweepStaleWip?: boolean;
  /**
   * Whether to file open issues with no `state/*` label under `state/triage`.
   * Board hygiene runs on every check; defaults to true.
   */
  normalizeState?: boolean;
  dryRun?: boolean;
  /** Injectable clock; defaults to the real current time. */
  now?: number;
  io?: IssuesCheckIo;
  /** Query open issues filtered by playbook stage (#1405). */
  stage?: PlaybookStageName;
  /** Playbook profile name (e.g. Light, Medium) for stage evaluation (#1405). */
  profile?: string;
}


export const ISSUES_CHECK_DEFAULT_HOSTNAME = "forge.mrs.uppidi.com";
export const ISSUES_CHECK_DEFAULT_REPO = "xpufx/paseo-plugin-helper";
export const ISSUES_CHECK_DEFAULT_STALE_WIP_HOURS = 2.0;

/**
 * Deterministic ordering for the priority tuple: numeric tiers, then the
 * lexicographic created_at string, exactly like Python's tuple comparison.
 */
function comparePriorityTuples(a: PriorityTuple, b: PriorityTuple): number {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  if (a[3] !== b[3]) return a[3] < b[3] ? -1 : 1;
  return 0;
}

/** Python `sorted()` order: code-point lexicographic. */
function sortedLabels(labels: Array<string | undefined>): string[] {
  return labels.filter((label): label is string => typeof label === "string").sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Order-independent deep equality for the cached signature comparison. */
function signaturesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => signaturesEqual(item, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    if (ka.length !== kb.length) return false;
    return ka.every((key) => signaturesEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
  }
  return false;
}

/**
 * Run one deterministic board check. Faithful port of the script's main():
 * sweep stale WIP, diff against the persisted board-state cache, rank
 * candidates, persist the new state. `exitCode` mirrors the CLI contract
 * (1 iff candidates were reported); callers render or consume
 * `rankedCandidates` directly.
 */
export async function runIssuesCheck(options: IssuesCheckOptions = {}): Promise<IssuesCheckOutcome> {
  const hostname = options.hostname ?? ISSUES_CHECK_DEFAULT_HOSTNAME;
  const repo = options.repo ?? ISSUES_CHECK_DEFAULT_REPO;
  const force = options.force ?? false;
  const all = options.all ?? false;
  const role = options.role ?? "orchestrator";
  const staleWipHours = options.staleWipHours ?? ISSUES_CHECK_DEFAULT_STALE_WIP_HOURS;
  const sweepStaleWip = options.sweepStaleWip ?? true;
  const normalizeState = options.normalizeState ?? true;
  const dryRun = options.dryRun ?? false;
  const io = options.io ?? createDefaultIssuesCheckIo();

  if (staleWipHours < 0) {
    throw new Error("--stale-wip-hours must be non-negative");
  }

  const fetched = await io.getOpenIssues(hostname, repo);
  if (!fetched.ok) {
    throw new IssuesCheckTransportError(fetched.error);
  }
  const issues = fetched.issues;
  if (issues.length === 0) {
    return { exitCode: 0, rankedCandidates: [], staleWipRecovery: [], stateTriage: [], savedState: {}, decisionTraces: [] };
  }

  const staleWipResults = sweepStaleWip
    ? await sweepStaleWipIssues(io, hostname, repo, issues, staleWipHours, {
        now: options.now,
        dryRun,
      })
    : [];

  const stateTriageResults = normalizeState
    ? await sweepStatelessIssues(io, hostname, repo, issues, { dryRun })
    : [];

  const cache = await io.loadCache(repo);
  const newState: Record<string, IssueSignature> = {};
  const candidates: RankedCandidate[] = [];
  const traces: DecisionTrace[] = [];
  const { trusted: trustedLogins, nonHuman: nonHumanLogins } = boardIdentityConfig();

  for (const issue of issues) {
    const num = issue.number;
    // Direct `issue["title"]`/`l["name"]` indexing in the source cannot be
    // expressed as a crash in typed TS; missing values coerce, which only
    // differs on payloads the API never produces.
    const title = typeof issue.title === "string" ? issue.title : "";
    const updatedAt = issue.updated_at ?? "";
    const labels = labelNames(issue);
    const labelStrings = labels.filter((label): label is string => typeof label === "string");
    const labelsSet = new Set<string>(labelStrings);

    // Playbook stage filter (#1405)
    const issueStage = extractStageFromLabels(labelStrings);
    if (options.stage && issueStage !== options.stage && !labelsSet.has(options.stage)) {
      continue;
    }

    const issueSig: IssueSignature = {
      updated_at: updatedAt,
      labels: sortedLabels(labels),
      comments_count: issue.comments ?? 0,
    };
    newState[String(num)] = issueSig;

    const cachedSig = cache?.[String(num)];
    const isNew = cachedSig == null;
    const isChanged = force ? true : !signaturesEqual(cachedSig, issueSig);

    const trace = new DecisionTraceBuilder(issue);

    if (
      setIntersects(labelsSet, ["attention/ignore"]) &&
      !labelsSet.has("priority/sos")
    ) {
      trace.guard("attention-ignore", "Issue carries attention/ignore (skipped)", true, ["attention/ignore"]);
      traces.push(trace.build("skipped", { category: "skipped", is_dispatchable: false, reason: "attention/ignore" }));
      continue;
    }

    // Universal human feedback precedence rule
    let isFeedback = false;
    let feedbackAuthor = "";
    let feedbackSnippet = "";
    if ((isChanged || force) && (issue.comments ?? 0) > 0) {
      const comments = await io.getLatestComments(hostname, repo, num, 2);
      if (comments.length > 0) {
        const lastComment = comments[comments.length - 1];
        const author = lastComment?.user?.login ?? "";
        const body = typeof lastComment?.body === "string" ? lastComment.body : "";
        if (trustedLogins.has(author) || (!body.includes("[x-agent]") && !body.includes("<sub>🤖") && !nonHumanLogins.has(author))) {
          // Verified human author
          isFeedback = true;
          feedbackAuthor = author;
          feedbackSnippet = body.slice(0, 100).replaceAll("\n", " ");
        }
      }
    }

    if (isFeedback) {
      const pTuple = calculatePriorityTuple(issue, true);
      const cl = classifyCandidate(issue, labelsSet, {
        isFeedback: true,
        feedbackInfo: { author: feedbackAuthor, snippet: feedbackSnippet },
        trace,
        repo,
        profile: options.profile,
      });
      candidates.push({
        number: num,
        title,
        labels: labelStrings,
        priority_tuple: pTuple,
        category: cl.category,
        is_dispatchable: cl.is_dispatchable,
        last_comment_by: feedbackAuthor,
        last_comment_snippet: feedbackSnippet,
        reason: cl.reason,
      });
      traces.push(trace.build("feedback", cl));
      continue;
    }

    // Check brand new (first-seen) issue — highest priority for orchestrator triage
    if (isNew && !issueStage) {
      const pTuple = calculatePriorityTuple(issue, true);
      const cl = classifyCandidate(issue, labelsSet, { isNew: true, trace, repo, profile: options.profile });
      candidates.push({
        number: num,
        title,
        labels: labelStrings,
        priority_tuple: pTuple,
        is_new: true,
        category: cl.category,
        is_dispatchable: cl.is_dispatchable,
        reason: cl.reason,
      });
      traces.push(trace.build("new", cl));
      continue;
    }

    const actionable = isActionable(labelsSet, role);
    trace.guard("is-actionable", `isActionable(role=${role})`, actionable);
    if (actionable) {
      if (isChanged || all || isNew) {
        const pTuple = calculatePriorityTuple(issue);
        const cl = classifyCandidate(issue, labelsSet, { trace, repo, profile: options.profile });
        candidates.push({
          number: num,
          title,
          labels: labelStrings,
          priority_tuple: pTuple,
          category: cl.category,
          is_dispatchable: cl.is_dispatchable,
          reason: cl.reason,
        });
        traces.push(trace.build("actionable", cl));
      } else {
        traces.push(trace.build("unchanged", { category: "unchanged", is_dispatchable: false, reason: "unchanged since last sweep" }));
      }
    } else {
      traces.push(trace.build("not-actionable", { category: "not-actionable", is_dispatchable: false, reason: `not actionable for role ${role}` }));
    }
  }


  await io.saveCache(newState, repo);

  if (candidates.length === 0) {
    return {
      exitCode: 0,
      rankedCandidates: [],
      staleWipRecovery: staleWipResults,
      stateTriage: stateTriageResults,
      savedState: newState,
      decisionTraces: traces,
    };
  }

  // Sort candidates deterministically by priority tuple (stable, like Python).
  candidates.sort((a, b) => comparePriorityTuples(a.priority_tuple, b.priority_tuple));

  return {
    exitCode: 1,
    rankedCandidates: candidates,
    staleWipRecovery: staleWipResults,
    stateTriage: stateTriageResults,
    savedState: newState,
    decisionTraces: traces,
  };
}

// ---------------------------------------------------------------------------
// Renderers (port of the script's output stage)
// ---------------------------------------------------------------------------

/**
 * Python `json.dumps(..., indent=2)` byte-compatible JSON: `ensure_ascii`
 * escapes anything outside printable ASCII, including astral code points as
 * surrogate pairs.
 */
function ensureAsciiJson(json: string): string {
  let out = "";
  for (const ch of json) {
    const code = ch.codePointAt(0) as number;
    // JSON.stringify already escaped every in-string control character; the
    // only raw control byte left is the structural indent newline (0x0a).
    // Python's ensure_ascii escapes exactly what is outside 0x20-0x7e.
    if (code === 0x0a || (code >= 0x20 && code <= 0x7e)) {
      out += ch;
    } else if (code > 0xffff) {
      const high = Math.floor((code - 0x10000) / 0x400) + 0xd800;
      const low = ((code - 0x10000) % 0x400) + 0xdc00;
      out += `\\u${high.toString(16).padStart(4, "0")}\\u${low.toString(16).padStart(4, "0")}`;
    } else {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    }
  }
  return out;
}

/**
 * Render the `--json` report exactly as the Python script prints it (the
 * trailing newline of `print()` excluded). `timestamp` is wall-clock; the
 * Python original formats it with microseconds and a `+00:00` offset while
 * JS dates carry millisecond precision — a recorded, unconsumed difference.
 */
export function renderIssuesCheckJson(outcome: IssuesCheckOutcome, timestamp = new Date().toISOString()): string {
  const payload = {
    timestamp,
    stale_wip_recovery: outcome.staleWipRecovery,
    ranked_candidates: outcome.rankedCandidates,
  };
  return ensureAsciiJson(JSON.stringify(payload, null, 2));
}

/** Python `%g` formatting (default precision 6) for the stale-WIP hours. */
function formatPythonG(value: number): string {
  if (value === 0) return "0";
  const exponent = Math.floor(Math.log10(Math.abs(value)));
  if (exponent < -4 || exponent >= 6) {
    const mantissa = value.toExponential(5).split("e");
    const digits = mantissa[0].replace(/\.?0+$/, "");
    const exp = Number(mantissa[1]);
    const sign = exp < 0 ? "-" : "+";
    return `${digits}e${sign}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  const decimals = Math.max(0, 5 - exponent);
  let out = value.toFixed(decimals);
  if (out.includes(".")) out = out.replace(/\.?0+$/, "");
  return out;
}

/**
 * Render the default markdown report exactly as the Python script prints it
 * (the trailing newline of `print()` excluded).
 */
export function renderIssuesCheckMarkdown(
  outcome: IssuesCheckOutcome,
  opts?: { hostname?: string; repo?: string; role?: IssuesCheckRole; staleWipHours?: number; dryRun?: boolean },
): string {
  const resolvedOpts = {
    hostname: opts?.hostname ?? ISSUES_CHECK_DEFAULT_HOSTNAME,
    repo: opts?.repo ?? ISSUES_CHECK_DEFAULT_REPO,
    role: opts?.role ?? "orchestrator",
    staleWipHours: opts?.staleWipHours ?? ISSUES_CHECK_DEFAULT_STALE_WIP_HOURS,
    dryRun: opts?.dryRun ?? false,
  };
  const lines: string[] = [];
  const candidates = outcome.rankedCandidates;
  const issueLink = (c: RankedCandidate) => `[#${c.number}](https://${resolvedOpts.hostname}/${resolvedOpts.repo}/issues/${c.number})`;

  const sosIdx = new Set<number>();
  const userAttentionIdx = new Set<number>();
  candidates.forEach((c, i) => {
    if (c.category === "sos") sosIdx.add(i);
  });
  candidates.forEach((c, i) => {
    if (c.category === "user_attention" && !sosIdx.has(i)) userAttentionIdx.add(i);
  });
  const dispatchableIdx = new Set<number>();
  candidates.forEach((c, i) => {
    if (c.is_dispatchable && !sosIdx.has(i) && !userAttentionIdx.has(i)) dispatchableIdx.add(i);
  });
  const inGroup = (i: number) => sosIdx.has(i) || userAttentionIdx.has(i) || dispatchableIdx.has(i);
  const byCategory = (category: string) =>
    candidates.map((c, i) => ({ c, i })).filter(({ c }) => c.category === category).map(({ i }) => i);
  const reviewIdx = byCategory("review");
  const verificationIdx = [...byCategory("verification"), ...byCategory("operator_verify")];
  const shapingIdx = byCategory("shaping");
  const gatedSpecIdx = byCategory("gated_spec");
  const reviewSet = new Set(reviewIdx);
  const verificationSet = new Set(verificationIdx);
  const shapingSet = new Set(shapingIdx);
  const gatedSpecSet = new Set(gatedSpecIdx);
  const othersIdx = candidates
    .map((_, i) => i)
    .filter(
      (i) =>
        !inGroup(i) &&
        !reviewSet.has(i) &&
        !verificationSet.has(i) &&
        !shapingSet.has(i) &&
        !gatedSpecSet.has(i),
    );

  const printSection = (title: string, idxs: number[]) => {
    if (idxs.length === 0) return;
    lines.push("", `## ${title} (${idxs.length})`, "");
    for (const i of idxs) {
      const c = candidates[i];
      const [tier, urgency, effort, age] = c.priority_tuple;
      const labels = c.labels.length > 0 ? c.labels.join(", ") : "_(no labels)_";
      lines.push(`- ${issueLink(c)} — ${c.title}`);
      lines.push(`  - **Score:** tier ${tier} · urgency ${urgency} · effort ${effort} · created ${age.slice(0, 10)}`);
      lines.push(`  - **Labels:** ${labels}`);
      lines.push(`  - **Action:** ${c.reason}`);
    }
  };

  lines.push("# Forgejo Deterministic Board Ranking");
  lines.push("", `**${candidates.length} actionable** · role \`${resolvedOpts.role}\` · repo \`${resolvedOpts.repo}\``);
  if (outcome.staleWipRecovery.length > 0) {
    const recovered = outcome.staleWipRecovery.filter((result) => result.recovered).length;
    const mode = resolvedOpts.dryRun ? "would recover" : "recovered";
    lines.push(
      "",
      `**Stale WIP:** ${mode} ${recovered}/${outcome.staleWipRecovery.length} issue(s) after ${formatPythonG(resolvedOpts.staleWipHours)}h`,
    );
  }

  printSection("CRITICAL SOS (PREEMPT ALL WORK)", [...sosIdx]);
  printSection("USER ATTENTION REQUIRED (AWAITING OPERATOR INPUT)", [...userAttentionIdx]);
  printSection("DISPATCHABLE TASKS - AUTONOMOUS EXECUTION (NO APPROVAL NEEDED)", [...dispatchableIdx]);
  printSection("DELIVERABLE VERIFICATION - READY FOR PRE-FLIGHT AUDIT", reviewIdx);
  printSection("OPERATOR ACCEPTANCE - AWAITING LIVE VERIFICATION", verificationIdx);
  printSection("PRE-CODE SHAPING - ORCHESTRATOR SPECIFICATION REQUIRED", shapingIdx);
  printSection("HOLDING FOR OPERATOR APPROVAL (SPEC CHECKLIST)", gatedSpecIdx);
  printSection("ORCHESTRATOR REASONING & TRIAGE", othersIdx);

  lines.push("", "---", "");
  lines.push("Dispatchable items can be executed immediately. Orchestrator reasons about the rest.");
  return `${lines.join("\n")}\n`;
}

/**
 * Render one {@link DecisionTrace} as a Forgejo comment body (#1415). Used by
 * the hook router's diagnostic comment mode to post the decision breakdown
 * onto each evaluated issue's timeline. Pure: the router performs the I/O.
 */
export function renderDecisionTraceComment(trace: DecisionTrace): string {
  const lines: string[] = [];
  lines.push("### Board Sweep Decision Trace");
  lines.push("");
  lines.push(`**Issue:** #${trace.number} — ${trace.title}`);
  lines.push(`**Labels:** ${trace.labels.length > 0 ? trace.labels.join(", ") : "_(none)_"}`);
  lines.push(`**Path:** \`${trace.path}\``);
  lines.push(`**Classification:** \`${trace.category}\` (dispatchable: ${trace.is_dispatchable ? "yes" : "no"})`);
  if (trace.matched_rule) lines.push(`**Matched rule:** \`${trace.matched_rule}\``);
  lines.push(`**Reason:** ${trace.reason}`);
  lines.push("");
  lines.push("**Evaluated guards:**");
  for (const g of trace.guards) {
    const mark = g.matched ? "[x]" : "[ ]";
    const labelStr = g.labels && g.labels.length > 0 ? ` [${g.labels.join(", ")}]` : "";
    lines.push(`- ${mark} \`${g.rule}\` — ${g.description}${labelStr}`);
  }
  lines.push("", "---", "_Posted automatically by the board sweep diagnostic mode (#1415)._");
  return lines.join("\n");
}
