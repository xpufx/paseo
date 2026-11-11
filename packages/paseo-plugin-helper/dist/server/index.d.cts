import { ZodType, z } from 'zod';
import { S as SettingsContract } from '../settings-BNRcFeSP.cjs';
import { SpawnOptions } from 'node:child_process';
import { x as FeatureDependencyResolution, n as CustomPillDefinition, r as CustomPillState, D as FeatureModule, M as ForgeIssue, O as ForgeLabel, ah as OpenIssuesInput, aj as OpenIssuesOutput, av as SearchIssuesInput, ax as SearchIssuesOutput, I as ForgeContextInput, K as ForgeContextOutput, a2 as IssueDetailInput, a4 as IssueDetailOutput, az as SetLabelInput, aB as SetLabelOutput, a as AddCommentInput, c as AddCommentOutput, j as CreateIssueInput, l as CreateIssueOutput, X as InstallLabelsInput, Z as InstallLabelsOutput, z as FeatureDisposer } from '../tickets-BnvMaAO2.cjs';
import { P as PluginRpcContract } from '../rpc-D27pph91.cjs';
import '../types-4TBN5lgi.cjs';

interface PluginStorageOptions<T> {
    defaultData?: T;
    /**
     * Base directory override. When provided, storage is located at path.join(baseDir, pluginId).
     * When omitted, defaults to path.join(resolvePaseoHome(), namespace ?? "plugin-data/xpufx", pluginId).
     */
    baseDir?: string;
    /**
     * Namespace directory under ~/.paseo. Defaults to "plugin-data/xpufx".
     */
    namespace?: string;
    /**
     * Optional Zod schema to validate and parse data on read/write, automatically applying defaults.
     */
    schema?: ZodType<T>;
}
interface StorageStats {
    path: string;
    fileCount: number;
    totalBytes: number;
    lastModified: Date | null;
}
/**
 * Resolve the real user home even when `HOME` points into an agent-mux profile.
 * A profile session has `HOME=~/.agent-mux/profiles/<provider>/<profile>` while
 * the live Paseo state stays on the host home. agent-mux exports `REAL_HOME` for
 * every profile session, so prefer it; otherwise strip the profile prefix so
 * paths under `~/.paseo` still resolve to the host (#1158, #973).
 */
declare function resolveHostHome(env?: NodeJS.ProcessEnv): string;
/**
 * Resolve the canonical `~/.paseo` directory. `PASEO_HOME` is the daemon's own
 * declaration of that root, so prefer it; otherwise anchor to the host home
 * rather than an agent-mux profile (#1158).
 */
declare function resolvePaseoHome(env?: NodeJS.ProcessEnv): string;
declare const DEFAULT_NAMESPACE_README = "# Paseo Plugins Storage (xpufx)\n\nThis directory is managed by `paseo-plugin-helper` to store persistent settings, cached metrics, and state for plugins.\n- Safe to inspect or backup.\n- Avoid editing files manually while the Paseo daemon is active.\n";
/**
 * Scoped, atomic filesystem-backed document storage for Paseo daemon plugins.
 * Automatically handles directory creation, atomic temporary file swaps,
 * schema validation, default state fallback, and isolated namespace auditing.
 * State lives under ~/.paseo/plugin-data/xpufx/<pluginId>/ by default.
 */
declare class PluginStorage<T extends Record<string, any>> {
    readonly pluginId: string;
    readonly filename: string;
    readonly pluginDir: string;
    readonly filePath: string;
    readonly namespaceDir: string | null;
    readonly defaultData?: T;
    readonly schema?: ZodType<T>;
    constructor(pluginId: string, filename?: string, options?: PluginStorageOptions<T>);
    private ensureDir;
    private getDefault;
    private parseData;
    /**
     * Checks if the backing state file exists.
     */
    exists(): boolean;
    /**
     * Reads data synchronously. If file does not exist, returns defaultData.
     */
    read(): T;
    /**
     * Reads data asynchronously.
     */
    readAsync(): Promise<T>;
    /**
     * Writes data atomically using a temporary file and atomic rename.
     */
    write(data: T): void;
    /**
     * Writes data atomically using async filesystem operations.
     */
    writeAsync(data: T): Promise<void>;
    /**
     * Writes data atomically using a temporary file and atomic rename. Alias for write().
     */
    save(data: T): void;
    /**
     * Writes data atomically using async filesystem operations. Alias for writeAsync().
     */
    saveAsync(data: T): Promise<void>;
    /**
     * Updates state synchronously using an updater function.
     */
    update(updater: (prev: T) => T): T;
    /**
     * Updates state asynchronously using an updater function.
     */
    updateAsync(updater: (prev: T) => Promise<T> | T): Promise<T>;
    /**
     * Removes the state file if it exists.
     */
    reset(): void;
    /**
     * Audits storage consumption, returning path, fileCount, totalBytes, and lastModified.
     */
    getStorageStats(): Promise<StorageStats>;
    /**
     * Alias for getStorageStats()
     */
    getStats(): Promise<StorageStats>;
}

/**
 * Structural server context interface satisfied by both Paseo v0.7 PluginContext
 * and Paseo v0.8 PluginServerContext.
 */
interface HandleableServerContext {
    handle(contract: any, handler: (input?: any) => any): any;
}
interface RegisterSettingsRpcOptions<TSettings> {
    /**
     * Optional callback invoked whenever settings are updated.
     */
    onUpdate?: (newSettings: TSettings, prevSettings: TSettings) => void | Promise<void>;
    /**
     * Optional callback invoked whenever settings are reset.
     */
    onReset?: (defaultSettings: TSettings, prevSettings: TSettings) => void | Promise<void>;
}
/**
 * Registers RPC handlers on the daemon PluginContext/PluginServerContext for a SettingsContract.
 * Connects get, update, and reset RPCs directly to atomic PluginStorage persistence.
 * Works with both Paseo v0.7 and Paseo v0.8.
 */
declare function registerSettingsRpc<TSettings extends Record<string, any>>(context: HandleableServerContext, contract: SettingsContract<TSettings>, storage: PluginStorage<TSettings>, options?: RegisterSettingsRpcOptions<TSettings>): void;
/**
 * Creates individual RPC handler functions (get, update, reset) for a SettingsContract.
 * Useful when registering handlers in root index.ts via plugin.handle() so that
 * Paseo's AST-based client compiler can cleanly strip all server registrations.
 */
declare function createSettingsHandlers<TSettings extends Record<string, any>>(contract: SettingsContract<TSettings>, storage: PluginStorage<TSettings>, options?: RegisterSettingsRpcOptions<TSettings>): {
    get: () => Promise<TSettings>;
    update: (input: unknown) => Promise<TSettings>;
    reset: () => Promise<TSettings>;
};

interface SharedPluginSettingsOptions<TSettings extends Record<string, any>> {
    suite: string;
    filename?: string;
    schema: ZodType<TSettings> & {
        partial?: () => ZodType<Partial<TSettings>>;
    };
    defaultData?: Partial<TSettings>;
    contract?: SettingsContract<TSettings>;
    contractName?: string;
    description?: string;
    namespace?: string;
    baseDir?: string;
    watchDebounceMs?: number;
}
type SharedSettingsListener<TSettings> = (settings: TSettings) => void;
interface SharedPluginSettings<TSettings extends Record<string, any>> {
    readonly suite: string;
    readonly contract: SettingsContract<TSettings>;
    readonly storage: PluginStorage<TSettings>;
    readonly filePath: string;
    get(): Promise<TSettings>;
    update(patch: Partial<TSettings>): Promise<TSettings>;
    reset(): Promise<TSettings>;
    read(): TSettings;
    reload(): TSettings;
    subscribe(listener: SharedSettingsListener<TSettings>): () => void;
    watch(listener: SharedSettingsListener<TSettings>): () => void;
    register(context: HandleableServerContext, options?: RegisterSettingsRpcOptions<TSettings>): void;
    createHandlers(options?: RegisterSettingsRpcOptions<TSettings>): {
        get: () => Promise<TSettings>;
        update: (input: unknown) => Promise<TSettings>;
        reset: () => Promise<TSettings>;
    };
    dispose(): void;
}
/**
 * Creates a suite-scoped settings store shared across independent sibling plugins.
 * Every plugin in the suite points at the same file
 * (`~/.paseo/plugin-data/xpufx/<suite>/<filename>`) through an atomic PluginStorage,
 * so an update written by Plugin A is immediately readable by Plugin B.
 */
declare function createSharedPluginSettings<TSettings extends Record<string, any>>(options: SharedPluginSettingsOptions<TSettings>): SharedPluginSettings<TSettings>;

/**
 * Strips single-line and multi-line comments and trailing commas from a JSONC string
 * without altering strings or URLs.
 */
declare function stripJsonComments(text: string): string;
/**
 * Safely parses a JSONC (JSON with comments and trailing commas) string.
 */
declare function parseJsonc<T = unknown>(text: string): T;
/**
 * Safely parses a JSONC string without throwing errors.
 * Returns the provided fallback value if parsing fails.
 */
declare function tryParseJsonc<T>(text: string, fallback: T): T;

interface RedactOptions {
    mask?: string;
    customSensitiveKeys?: string[];
    preserveLength?: boolean;
}
/**
 * Deeply redacts sensitive keys and values in an object or primitive before logging or sending over RPC.
 */
declare function redactSecrets<T>(target: T, options?: RedactOptions): T;

interface SafeSpawnOptions extends SpawnOptions {
    timeoutMs?: number;
    maxBuffer?: number;
}
interface SafeSpawnResult {
    stdout: string;
    stderr: string;
    code: number | null;
    signal: NodeJS.Signals | null;
    durationMs: number;
}
/**
 * Spawns a process safely with timeout management, stdout/stderr capture,
 * and clean process group termination without shell vulnerabilities.
 */
declare function safeSpawn(command: string, args?: string[], options?: SafeSpawnOptions): Promise<SafeSpawnResult>;
/**
 * Executes a shell command line string with timeout protection, stdout/stderr capture,
 * and clean process termination.
 */
declare function safeExec(command: string, options?: SafeSpawnOptions): Promise<SafeSpawnResult>;

interface CpuCoreMetrics {
    model: string;
    speed: number;
    usagePercent: number;
}
interface SystemMetrics {
    hostname: string;
    platform: NodeJS.Platform;
    arch: string;
    uptimeSeconds: number;
    cpu: {
        model: string;
        cores: number;
        usagePercent: number;
        loadAverage: [number, number, number];
    };
    memory: {
        totalBytes: number;
        freeBytes: number;
        usedBytes: number;
        usedPercent: number;
    };
}
/**
 * Samples CPU ticks and calculates delta usage percentage over time.
 */
declare class CpuSampler {
    private lastSample;
    constructor();
    private getTicks;
    /**
     * Computes the CPU usage delta since the previous sample (or between two samples).
     * Returns average usage percentage (0 - 100) and per-core breakdown.
     */
    sample(): {
        usagePercent: number;
        perCore: number[];
    };
}
/**
 * Returns instant system resources and metrics (CPU, RAM, load averages, uptime).
 */
declare function getSystemMetrics(sampler?: CpuSampler): SystemMetrics;

type LogLevel = "debug" | "info" | "warn" | "error";
/**
 * Resolves the minimum log level from the environment. Precedence:
 * `PASEO_PLUGIN_LOG_LEVEL` > `PASEO_LOG_LEVEL` > `PASEO_DEBUG=1` (debug).
 * Returns undefined when nothing is set so callers can apply their default.
 */
declare function resolveMinLevelFromEnv(env?: NodeJS.ProcessEnv): LogLevel | undefined;
/**
 * True when running in production. Retained for callers that need a
 * production check; note the default log level no longer keys off this.
 */
declare function isProductionEnv(env?: NodeJS.ProcessEnv): boolean;
/**
 * Default rule (documented for operators):
 * explicit `PASEO_PLUGIN_LOG_LEVEL`/`PASEO_LOG_LEVEL`/`PASEO_DEBUG` always wins;
 * otherwise `info` in every environment — including `NODE_ENV=development`/`dev`
 * and when no env var is set at all. Debug requires an explicit level; the
 * environment name alone never lifts the floor.
 */
declare function resolveDefaultMinLevel(env?: NodeJS.ProcessEnv): LogLevel;
interface PluginLoggerOptions {
    /**
     * Version of the plugin.
     * If omitted, automatically resolves from `package.json` (augmented by git tag/hash).
     */
    version?: string;
    /**
     * Whether to emit a formatted startup banner on initialization.
     * Defaults to `true`.
     */
    banner?: boolean;
    /**
     * Subsystem or module tag within the plugin (e.g. "poller", "mcp-client").
     */
    subsystem?: string;
    /**
     * Minimum log level to print. Defaults to resolveDefaultMinLevel():
     * info unless an explicit level is set via the environment.
     */
    minLevel?: LogLevel;
    /**
     * Optional custom metadata key-values to include in the startup banner.
     */
    meta?: Record<string, string | number | boolean>;
}
interface PluginLogger {
    debug(message: string, data?: unknown): void;
    info(message: string, data?: unknown): void;
    warn(message: string, data?: unknown): void;
    error(message: string, data?: unknown): void;
    /** Surfaces a caught/suppressed error at debug level so it reaches the plugin log. */
    suppressed(context: string, error: unknown): void;
    child(subsystemOrOptions: string | Partial<PluginLoggerOptions>): PluginLogger;
}
/**
 * Creates a structured logger for Paseo plugins.
 * By default, displays the plugin name and version in startup logs and tags each line
 * for Paseo's log stream without fragmented multi-line JSON.
 *
 * If `options.version` is omitted, it automatically resolves the version from `package.json`
 * augmented with git metadata.
 */
declare function createPluginLogger(pluginId: string, options?: PluginLoggerOptions): PluginLogger;

interface ResolveVersionOptions {
    /**
     * Root directory of the plugin (defaults to `process.cwd()`).
     */
    cwd?: string;
    /**
     * Whether to augment development versions with git commit short hash
     * (e.g. "0.1.0-dev.bfe901a" if not an exact tag).
     * Defaults to `true`.
     */
    includeGit?: boolean;
    /**
     * Fallback string if neither package.json nor git metadata can be found.
     * Defaults to "0.0.0".
     */
    fallback?: string;
}
/**
 * Resolves the plugin version from `package.json`, augmented by Git tag / commit hash.
 *
 * Precedence:
 * 1. Exact Git tag on current commit (e.g. "v0.1.2" or "0.1.2")
 * 2. `package.json` version (augmented with "-dev.hash" if in git and not on an exact release tag)
 * 3. Git commit short hash fallback (e.g. "dev-bfe901a")
 * 4. Fallback string (defaults to "0.0.0")
 */
declare function resolvePluginVersion(options?: ResolveVersionOptions): string;
interface StampVersionOptions extends ResolveVersionOptions {
    /**
     * Destination TypeScript / JavaScript file path.
     * Defaults to "./version.ts" or "./src/version.ts".
     */
    targetFile?: string;
}
/**
 * Build-time utility to stamp the resolved version into a TypeScript file (e.g. `version.ts`),
 * allowing client code (React Native) to import `PLUGIN_VERSION` directly without
 * needing `node:fs` or `process.cwd()` at runtime.
 */
declare function stampVersion(options?: StampVersionOptions): {
    version: string;
    targetFile: string;
    updated: boolean;
};

interface PingHostOptions {
    timeoutMs?: number;
}
/**
 * Checks whether a TCP port is currently open and accepting connections on a host.
 */
declare function isPortOpen(port: number, host?: string, options?: PingHostOptions): Promise<boolean>;
/**
 * Finds an available TCP port starting from startPort.
 * Tries up to maxAttempts ports.
 */
declare function findAvailablePort(startPort?: number, maxAttempts?: number, host?: string): Promise<number>;
/**
 * Pings a host and port via TCP to verify connectivity.
 */
declare function pingHost(host: string, port: number, options?: PingHostOptions): Promise<boolean>;

interface PeriodicTaskOptions {
    intervalMs: number;
    task: () => Promise<void> | void;
    onError?: (err: unknown, failureCount: number) => void;
    runImmediately?: boolean;
    maxBackoffMs?: number;
    /**
     * Logger for suppressed failures. Defaults to a level-gated
     * `periodic-task` logger so debug lines stay silent unless debug is enabled.
     */
    logger?: PluginLogger;
}
interface PeriodicTaskHandle {
    stop: () => void;
    isRunning: () => boolean;
    triggerNow: () => Promise<void>;
}
/**
 * Creates a resilient periodic background task loop for Paseo plugin daemons.
 * Implements exponential backoff on consecutive failures and safe teardown hooks.
 */
declare function createPeriodicTask(options: PeriodicTaskOptions): PeriodicTaskHandle;

interface McpServerConfig {
    command: string;
    args?: string[];
    env?: Record<string, string>;
    disabled?: boolean;
    autoApprove?: string[];
    [key: string]: unknown;
}
interface McpConfigTarget {
    /**
     * Absolute or relative path to the configuration file.
     * Supports '~' expansion (e.g. "~/.claude.json").
     */
    path: string;
    /**
     * The top-level key under which MCP servers are defined.
     * Defaults to "mcpServers".
     */
    key?: string;
    /**
     * If true, creates a timestamped backup file before modifying an existing file.
     */
    backup?: boolean;
}
interface UpsertMcpServerOptions {
    /**
     * Target config file path or McpConfigTarget descriptor.
     */
    target: string | McpConfigTarget;
    /**
     * Unique name of the MCP server entry (e.g. "paseo-gateway", "top", "x-comms").
     */
    serverName: string;
    /**
     * MCP server configuration object (command, args, env, etc.).
     */
    config: McpServerConfig;
    /**
     * Override backup option. If true, creates a backup before modifying.
     */
    backup?: boolean;
}
interface RemoveMcpServerOptions {
    /**
     * Target config file path or McpConfigTarget descriptor.
     */
    target: string | McpConfigTarget;
    /**
     * Name of the MCP server entry to remove.
     */
    serverName: string;
    /**
     * Override backup option. If true, creates a backup before removing.
     */
    backup?: boolean;
}
interface McpMutationResult {
    filePath: string;
    serverName: string;
    changed: boolean;
    action: "created" | "updated" | "unchanged" | "removed" | "not_found";
    backupPath?: string;
}
/**
 * Standard known MCP configuration paths across major developer tools and agent runners.
 * Note: These are pure path resolvers with zero filesystem scanning or heuristics.
 */
declare const McpConfigPaths: {
    /**
     * Claude Desktop configuration path per operating system:
     * - macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
     * - Windows: %APPDATA%/Claude/claude_desktop_config.json
     * - Linux: ~/.config/Claude/claude_desktop_config.json
     */
    claudeDesktop(): string;
    /**
     * Claude Code CLI global configuration: ~/.claude.json
     */
    claudeCode(): string;
    /**
     * OpenCode configuration path: ~/.config/opencode/opencode.json
     */
    openCode(): string;
    /**
     * Cursor editor MCP configuration: ~/.cursor/mcp.json
     */
    cursor(): string;
    /**
     * Gemini / Antigravity CLI configuration: ~/.gemini/config/mcp_config.json
     */
    gemini(): string;
    /**
     * Pi CLI agent configuration: ~/.pi/config.json
     */
    pi(): string;
};
/**
 * Expands '~' to the user's home directory.
 */
declare function expandPath(targetPath: string): string;
/**
 * Retrieves an MCP server definition from a config file.
 * Returns null if the file, key, or server does not exist.
 */
declare function getMcpServer(target: string | McpConfigTarget, serverName: string): McpServerConfig | null;
/**
 * Upserts an MCP server definition into an agent or tool configuration file.
 *
 * Guarantees:
 * 1. Namespaced idempotency: If the server configuration already exists and matches,
 *    no write occurs, preventing file watcher thrashing.
 * 2. JSONC safe: Reads files containing comments or trailing commas without crashing.
 * 3. Atomic writes: Uses temporary files and atomic rename to prevent corruption.
 * 4. Optional backups: Can create a timestamped backup before modifying existing files.
 */
declare function upsertMcpServer(options: UpsertMcpServerOptions): McpMutationResult;
/**
 * Removes an MCP server definition from a config file.
 *
 * Guarantees:
 * 1. Safe no-op: If the file or server does not exist, no write occurs.
 * 2. Atomic writes: Cleanly removes the key and updates the file atomically.
 * 3. Optional backups: Can create a timestamped backup before removal.
 */
declare function removeMcpServer(options: RemoveMcpServerOptions): McpMutationResult;

interface McpStdioInjectionConfig {
    type: "stdio";
    command: string;
    args?: string[];
    env?: Record<string, string>;
    alwaysLoad?: boolean;
    instructions?: string;
}
interface McpHttpInjectionConfig {
    type: "http";
    url: string;
    headers?: Record<string, string>;
    alwaysLoad?: boolean;
    instructions?: string;
}
interface McpSseInjectionConfig {
    type: "sse";
    url: string;
    headers?: Record<string, string>;
    alwaysLoad?: boolean;
    instructions?: string;
}
type McpInjectionConfig = McpStdioInjectionConfig | McpHttpInjectionConfig | McpSseInjectionConfig;
interface AgentCreateInjectionConfig {
    mcpServers?: Record<string, McpInjectionConfig>;
    [key: string]: unknown;
}
interface AgentCreateInjectionRequest {
    config: AgentCreateInjectionConfig;
    env?: Record<string, string>;
    [key: string]: unknown;
}
type McpInjectionFilter = (input: {
    request: AgentCreateInjectionRequest;
}) => boolean;
type McpInjectionHookHandler = (input: {
    request: AgentCreateInjectionRequest;
}, context?: unknown) => AgentCreateInjectionRequest | void | Promise<AgentCreateInjectionRequest | void>;
interface McpInjectionServer {
    before(name: string, handler: (input: {
        request: any;
    }, context?: any) => any): () => void;
}
interface RegisterMcpInjectionOptions {
    serverName: string;
    config: McpInjectionConfig;
    filter?: McpInjectionFilter;
}
declare function registerMcpInjection(server: McpInjectionServer, options: RegisterMcpInjectionOptions): () => void;

interface PaseoPluginInfo {
    id: string;
    path: string;
    enabled: boolean;
    status: "running" | "disabled" | "failed" | string;
    source?: "directory" | "git" | string;
    remote?: string;
    ref?: string;
    commit?: string;
    error?: string;
}
type PluginStatusFilter = "all" | "enabled" | "disabled" | "running" | "failed";
interface ListPluginsOptions {
    /** Filter results by status or enablement. Defaults to "all". */
    filter?: PluginStatusFilter;
    /** In-memory TTL cache duration in milliseconds. Defaults to 5000ms. */
    cacheTtlMs?: number;
    /** If true, bypasses the in-memory cache and queries the daemon fresh. */
    forceRefresh?: boolean;
}
/** Normalized presence record returned to plugin code by `listPlugins(context)`. */
interface PluginPresence {
    id: string;
    status: string;
    enabled: boolean;
}
/**
 * Minimal structural view of the daemon plugin surface a plugin may reach
 * through `context.paseo`. Current SDK `PaseoApi` exposes no plugins actions,
 * so this stays optional and duck-typed; when absent the helper falls back to
 * the daemon's existing `paseo plugin ls --json` query.
 */
interface PaseoPluginsSurface {
    list(): Promise<unknown>;
}
/**
 * Handler/hook context shape plugin server code passes to the presence API.
 * `paseo` stays `unknown` so the real `PluginHandlerContext` (whose `paseo` is
 * the SDK `PaseoApi`) is assignable even though current SDK builds expose no
 * plugins actions; the surface is duck-typed at call time.
 */
interface PluginRegistryContext {
    paseo?: unknown;
}
interface PluginQueryOptions {
    cacheTtlMs?: number;
    forceRefresh?: boolean;
}
/**
 * Clears the in-memory plugin list and presence caches.
 */
declare function clearPluginCache(): void;
/**
 * Lists plugins. Called with a plugin/handler `context`, returns normalized
 * presence records `{ id, status, enabled }` resolved through the daemon (see
 * `listPluginPresence`); absence tolerates to `[]`. Called without a context,
 * returns the legacy full `PaseoPluginInfo[]` metadata list.
 */
declare function listPlugins(context: PluginRegistryContext | null | undefined, options?: PluginQueryOptions): Promise<PluginPresence[]>;
declare function listPlugins(options?: ListPluginsOptions): Promise<PaseoPluginInfo[]>;
/**
 * Retrieves metadata for a specific plugin by ID.
 * Returns null if the plugin is not installed or found.
 */
declare function getPluginInfo(pluginId: string, options?: {
    cacheTtlMs?: number;
    forceRefresh?: boolean;
}): Promise<PaseoPluginInfo | null>;
/**
 * Checks whether a plugin is installed in Paseo.
 *
 * Two forms:
 * - `isPluginInstalled(pluginId, options?)` — legacy metadata query: true when
 *   the plugin appears in the full plugin list at all.
 * - `isPluginInstalled(context, id, options?)` — presence query: true only when
 *   the plugin is usable (present, enabled, and status "running"). Anything else
 *   — absent, disabled, failed, unknown — resolves to false. A missing daemon
 *   surface tolerates to false, never throws.
 */
declare function isPluginInstalled(pluginId: string, options?: PluginQueryOptions): Promise<boolean>;
declare function isPluginInstalled(context: PluginRegistryContext | null | undefined, id: string, options?: PluginQueryOptions): Promise<boolean>;
/**
 * Checks whether a plugin is installed and marked as enabled in Paseo.
 */
declare function isPluginEnabled(pluginId: string, options?: {
    cacheTtlMs?: number;
    forceRefresh?: boolean;
}): Promise<boolean>;
/**
 * Checks whether a plugin is currently running in the Paseo daemon.
 */
declare function isPluginRunning(pluginId: string, options?: {
    cacheTtlMs?: number;
    forceRefresh?: boolean;
}): Promise<boolean>;
interface ServerResolveFeatureDependenciesOptions extends PluginQueryOptions {
    /** Optional context for plugin presence (preferred over daemon CLI). */
    context?: PluginRegistryContext | null;
    /** Map of provider plugin id -> feature module ids it exposes. */
    availableFeatures?: Record<string, readonly string[]> | Map<string, readonly string[]> | null;
}
/**
 * Resolve declared feature dependencies at runtime against installed/running
 * plugins.
 *
 * Accepts flexible argument ordering:
 *   resolveFeatureDependencies(dependencies, contextOrOptions?, maybeOptions?)
 *   resolveFeatureDependencies(context, dependencies, maybeOptions?)
 */
declare function resolveFeatureDependencies(first: unknown, second?: unknown, third?: unknown): Promise<FeatureDependencyResolution>;

/**
 * Discovers and validates all custom pill configuration files (.json / .jsonc)
 * from a directory (e.g. ~/.paseo/top/pills or ~/.paseo/custom-pills).
 */
declare function discoverCustomPillConfigs(dirPath: string, logger?: PluginLogger): Promise<CustomPillDefinition[]>;
interface CustomPillPollerOptions {
    /**
     * Initial list of custom pill definitions.
     */
    pills?: CustomPillDefinition[];
    /**
     * Optional directory to discover .json / .jsonc configs from.
     */
    configDir?: string;
    /**
     * Custom environment variables passed to all executed commands
     * (e.g. PASEO_AGENT_ID, PASEO_WORKSPACE_ID).
     */
    env?: Record<string, string>;
    /**
     * Working directory for executed commands. Defaults to process.cwd().
     */
    cwd?: string;
    /**
     * Optional structured logger.
     */
    logger?: PluginLogger;
    /**
     * Callback fired whenever any custom pill state changes.
     */
    onUpdate?: (states: CustomPillState[]) => void;
}
/**
 * Managed server poller for user-defined declarative custom metric pills.
 * Periodically executes shell commands, computes statuses via thresholds,
 * and maintains reactive live state.
 */
declare class CustomPillPoller {
    private pills;
    private states;
    private timers;
    private inFlight;
    private running;
    private options;
    constructor(options?: CustomPillPollerOptions);
    /**
     * Starts the polling loops for all configured custom pills.
     */
    start(): Promise<void>;
    /**
     * Manually triggers an immediate execution of a single custom pill.
     */
    pollPill(pillId: string): Promise<CustomPillState | undefined>;
    /**
     * Executes the on-demand drilldown command configured in pill.modal.command.
     */
    runModalCommand(pillId: string): Promise<{
        output?: string;
        error?: string;
    }>;
    /**
     * Updates or reconciles the list of pill definitions dynamically.
     */
    updatePills(newPills: CustomPillDefinition[]): void;
    /**
     * Returns live state for a single custom pill.
     */
    getState(pillId: string): CustomPillState | undefined;
    /**
     * Returns live states for all custom pills.
     */
    getAllStates(): CustomPillState[];
    /**
     * Stops all active polling loops and clears resources.
     */
    stop(): void;
    private schedulePill;
    private notifyUpdate;
}
interface CustomPillsFeatureOptions {
    id?: string;
    configDir?: string;
    logger?: PluginLogger;
    poller?: CustomPillPoller;
    contracts?: {
        get?: PluginRpcContract;
        list?: PluginRpcContract;
        run?: PluginRpcContract;
    };
    handlers?: {
        get?: (input?: any) => Promise<any> | any;
        list?: (input?: any) => Promise<any> | any;
        run?: (input: any) => Promise<any> | any;
    };
    onMount?: (poller: CustomPillPoller) => void;
    startPoller?: boolean;
}
/**
 * Creates a reusable FeatureModule for declarative custom metric pills (#933).
 */
declare function createCustomPillsFeature<TServerContext = any, TClientContext = any>(options?: CustomPillsFeatureOptions): FeatureModule<TServerContext, TClientContext>;

interface RpcGuardOptions<T> {
    timeoutMs?: number;
    maxInflight?: number;
    getStale?: () => T | null | undefined;
    onTimeout?: (info: {
        timeoutMs: number;
        inflight: number;
    }) => void;
    onSaturated?: (info: {
        maxInflight: number;
    }) => void;
}
interface GuardedRpcHandler<TInput, TOutput> {
    (input?: TInput): Promise<TOutput>;
    inflight(): number;
}
declare function guardRpcHandler<TInput, TOutput>(handler: (input?: TInput) => Promise<TOutput> | TOutput, options?: RpcGuardOptions<TOutput>): GuardedRpcHandler<TInput, TOutput>;
interface LoopWatchdogOptions {
    thresholdMs?: number;
    intervalMs?: number;
    onLag?: (lagMs: number) => void;
}
declare function createLoopWatchdog(options?: LoopWatchdogOptions): () => void;

interface AgentIdentity {
    id?: string;
    name?: string;
    model?: string;
    provider?: string;
    repo?: string;
    branch?: string;
    envelopeText?: string;
}
interface AgentIdentityOptions {
    timeoutMs?: number;
    envelopeCommand?: string;
}
declare function getAgentIdentity(options?: AgentIdentityOptions): Promise<AgentIdentity | null>;

declare const DEFAULT_BEACON_LABEL_PREFIX = "beacon:";
declare const BEACON_COLORS: readonly ["violet", "sky", "emerald", "orange", "pink", "indigo", "teal", "red", "amber", "blue"];
type BeaconColor = (typeof BEACON_COLORS)[number];
interface BeaconLabelState {
    name: string;
    color?: string;
    titleSuffix?: string;
    title?: string;
    workspaceId?: string;
}
interface BeaconSetOptions extends BeaconLabelState {
    workspaceId: string;
}
interface BeaconBlinkOptions {
    workspaceId?: string;
    a: BeaconLabelState;
    b: BeaconLabelState;
    intervalMs?: number;
    rounds?: number;
    restoreOnDone?: boolean;
}
interface BeaconClearOptions {
    workspaceId?: string;
    name?: string;
    restoreTitle?: boolean;
}
interface WorkspaceTitleHandle {
    setTitle?: (title: string) => unknown;
}
interface BeaconDaemonClient {
    setWorkspaceLabel?: (args: unknown) => unknown;
    updateWorkspaceLabel?: (args: unknown) => unknown;
    removeWorkspaceLabel?: (args: unknown) => unknown;
    [key: string]: unknown;
}
interface WorkspaceBeaconOptions {
    workspaceHandle?: WorkspaceTitleHandle | null;
    daemonClient?: BeaconDaemonClient | null;
    labelPrefix?: string;
    baseTitle?: string;
    logger?: PluginLogger;
}
interface BeaconSetResult {
    labelApplied: boolean;
    titleApplied: boolean;
    labelName?: string;
    title?: string;
}
interface BeaconClearResult {
    labelCleared: boolean;
    titleRestored: boolean;
}
interface BeaconBlinkHandle {
    stop: () => void;
    done: Promise<void>;
}
declare function resolveBeaconLabelName(name: string, prefix?: string): string;
declare function normalizeBeaconColor(color: string | undefined): string | undefined;
declare class WorkspaceBeacon {
    private workspaceHandle?;
    private daemonClient?;
    private labelPrefix;
    private baseTitle?;
    private logger?;
    private originalTitles;
    private blinkTimers;
    constructor(options?: WorkspaceBeaconOptions);
    setOptions(options: Partial<WorkspaceBeaconOptions>): void;
    get activeBlinks(): number;
    set(options: BeaconSetOptions): Promise<BeaconSetResult>;
    blink(options: BeaconBlinkOptions): BeaconBlinkHandle;
    clear(options?: BeaconClearOptions): Promise<BeaconClearResult>;
    stopAll(): void;
    private resolveTitle;
    private applyLabel;
    private detachLabel;
    setOriginalTitle(workspaceId: string, title: string): void;
    hasOriginalTitle(workspaceId: string): boolean;
    getOriginalTitle(workspaceId: string): string | undefined;
    private applyTitle;
    private restoreTitle;
    private stopBlink;
}
declare function createWorkspaceBeacon(options?: WorkspaceBeaconOptions): WorkspaceBeacon;

/** `[remote "origin"]` URL from git config text, or null when absent. */
declare function parseOriginUrl(config: string | null | undefined): string | null;
/** `gitdir:` target from a linked-worktree `.git` file, or null. */
declare function parseGitDirPointer(contents: string | null | undefined): string | null;
/**
 * Read the workspace's git origin URL without shelling out. Handles both a
 * normal `.git` directory and a linked-worktree `.git` file. Never throws:
 * an unreadable or non-git directory yields null.
 */
declare function gitOriginForDirectory(directory: string): Promise<string | null>;
declare const NEGATIVE_PROBE_TTL_MS = 300000;
type GuardLogLevel = "info" | "debug" | "warn";
declare class ForgeGuard {
    private readonly probes;
    private readonly quietLogged;
    private readonly failures;
    private readonly now;
    private readonly negativeProbeTtlMs;
    constructor(options?: {
        now?: () => number;
        negativeProbeTtlMs?: number;
    });
    /**
     * Cached verdict: a host that speaks the forge API stays cached, a negative
     * verdict expires. Null means the caller must probe.
     */
    cachedProbe(host: string): boolean | null;
    recordProbe(host: string, speaksForgeApi: boolean): void;
    /** Skip-log level for a non-forge host: info the first time, debug after. */
    skipLogLevel(host: string): GuardLogLevel;
    /** List-failure level: warn the first time per repo, debug on repeats. */
    failureLogLevel(host: string, repo: string): GuardLogLevel;
    /** A successful list clears the backoff so the next failure warns again. */
    noteSuccess(host: string, repo: string): void;
}
interface ForgeClientOptions {
    host: string;
    token?: string;
    timeoutMs?: number;
}
interface ForgejoLabel {
    id: number;
    name: string;
    color?: string;
    exclusive?: boolean;
    description?: string;
}
interface ForgejoComment {
    id: number;
    author: string;
    createdAt: string;
    updatedAt: string;
    body: string;
    url: string;
}
interface ForgejoIssueDetail {
    number: number;
    title: string;
    state: string;
    labels: string[];
    labelDetails: ForgeLabel[];
    body: string;
    author: string;
    createdAt: string;
    updatedAt: string;
    webUrl: string;
    comments: ForgejoComment[];
}
declare class ForgeClient {
    readonly host: string;
    private readonly baseUrl;
    private readonly token?;
    private readonly timeoutMs;
    constructor(options: ForgeClientOptions);
    private requestWithStatus;
    private request;
    repoIsPublic(repo: string): Promise<boolean | null>;
    isForgeHost(): Promise<boolean>;
    hasToken(): boolean;
    tokenIsValid(): Promise<boolean | null>;
    repoWritePermission(repo: string): Promise<boolean | null>;
    openIssueCount(repo: string): Promise<number | null>;
    private anonymousRepo;
    listIssues(repo: string, page?: number, limit?: number): Promise<{
        issues: ForgeIssue[];
        hasMore: boolean;
    } | null>;
    searchIssues(repo: string, query: string, page?: number, limit?: number): Promise<{
        issues: ForgeIssue[];
        hasMore: boolean;
    } | null>;
    listComments(repo: string, issueNumber: number): Promise<ForgejoComment[] | null>;
    getIssue(repo: string, host: string, issueNumber: number): Promise<ForgejoIssueDetail | null>;
    listLabels(repo: string): Promise<ForgejoLabel[] | null>;
    createLabel(repo: string, label: {
        name: string;
        color: string;
        exclusive: boolean;
        description: string;
    }): Promise<boolean>;
    deleteLabel(repo: string, id: number): Promise<boolean>;
    resolveLabelIds(repo: string, names: string[], cachedLabels?: ForgejoLabel[]): Promise<number[]>;
    setLabels(repo: string, issueNumber: number, add: string[], remove: string[], cachedRepoLabels?: ForgejoLabel[]): Promise<string[] | null>;
    addComment(repo: string, issueNumber: number, body: string): Promise<number | null>;
    createIssue(repo: string, issue: {
        title: string;
        body?: string;
        labels?: string[];
    }): Promise<number | null>;
}
declare function resolveForgeToken(host: string, options?: TicketHandlerOptions): Promise<string | undefined>;
declare function resolveDefaultForgeHost(): Promise<string>;
declare function storedForgeSelection(directory: string | undefined, storagePluginId?: string): Promise<string | undefined>;
interface TicketHandlerOptions {
    storagePluginId?: string;
    resolveToken?: (host: string) => Promise<string | undefined | null>;
    guard?: ForgeGuard;
}
interface TicketHandlers {
    handleOpenIssues(input: OpenIssuesInput): Promise<OpenIssuesOutput>;
    handleSearchIssues(input: SearchIssuesInput): Promise<SearchIssuesOutput>;
    handleForgeContext(input: ForgeContextInput): Promise<ForgeContextOutput>;
    handleIssueDetail(input: IssueDetailInput): Promise<IssueDetailOutput>;
    handleSetLabel(input: SetLabelInput): Promise<SetLabelOutput>;
    handleAddComment(input: AddCommentInput): Promise<AddCommentOutput>;
    handleCreateIssue(input: CreateIssueInput): Promise<CreateIssueOutput>;
    handleInstallLabels(input: InstallLabelsInput): Promise<InstallLabelsOutput>;
}
declare function createTicketHandlers(options?: TicketHandlerOptions): TicketHandlers;
declare const handleOpenIssues: (input: OpenIssuesInput) => Promise<{
    repo: string | null;
    host: string | null;
    issues: {
        number: number;
        title: string;
        state: string;
        labels: string[];
        labelDetails: {
            name: string;
            color?: string | undefined;
            description?: string | undefined;
        }[];
        comments: number;
        updatedAt?: string | undefined;
        createdAt?: string | undefined;
        author?: string | undefined;
        url?: string | undefined;
        body?: string | undefined;
        remoteUrl?: string | undefined;
        repo?: string | undefined;
        branch?: string | undefined;
    }[];
    openIssueCount: number | null;
    page: number;
    hasMore: boolean;
    derivedRemote: string | null;
    remoteSource: "explicit" | "derived" | null;
    repoPublic: boolean | null;
    tokenPresent: boolean;
    tokenValid: boolean | null;
    repoWritePermission: boolean | null;
    error?: string | undefined;
}>;
declare const handleSearchIssues: (input: SearchIssuesInput) => Promise<{
    repo: string | null;
    host: string | null;
    issues: {
        number: number;
        title: string;
        state: string;
        labels: string[];
        labelDetails: {
            name: string;
            color?: string | undefined;
            description?: string | undefined;
        }[];
        comments: number;
        updatedAt?: string | undefined;
        createdAt?: string | undefined;
        author?: string | undefined;
        url?: string | undefined;
        body?: string | undefined;
        remoteUrl?: string | undefined;
        repo?: string | undefined;
        branch?: string | undefined;
    }[];
    page: number;
    hasMore: boolean;
    error?: string | undefined;
}>;
declare const handleForgeContext: (input: ForgeContextInput) => Promise<{
    directory: string | null;
    derivedRemote: string | null;
    derivedHost: string | null;
    derivedRepo: string | null;
}>;
declare const handleIssueDetail: (input: IssueDetailInput) => Promise<{
    repo: string | null;
    issue: {
        number: number;
        title: string;
        state: string;
        labels: string[];
        labelDetails: {
            name: string;
            color?: string | undefined;
            description?: string | undefined;
        }[];
        body: string;
        author: string;
        createdAt: string;
        updatedAt: string;
        webUrl: string;
        comments: {
            id: number;
            author: string;
            createdAt: string;
            updatedAt: string;
            body: string;
            url: string;
            envelope: {
                commentId: number;
                sessionTitle: string;
                agentShortId: string;
                model: string | null;
                repo: string | null;
                branch: string | null;
                postedAt: string | null;
                commitShas: string[];
                paseoLinks: string[];
                serverId: string | null;
            } | null;
        }[];
        envelopes: {
            commentId: number;
            sessionTitle: string;
            agentShortId: string;
            model: string | null;
            repo: string | null;
            branch: string | null;
            postedAt: string | null;
            commitShas: string[];
            paseoLinks: string[];
            serverId: string | null;
        }[];
    } | null;
    fetchedAt: string;
    repoPublic: boolean | null;
    tokenPresent: boolean;
    tokenValid: boolean | null;
    repoWritePermission: boolean | null;
    error?: string | undefined;
}>;
declare const handleSetLabel: (input: SetLabelInput) => Promise<{
    number: number;
    labels: string[];
    error?: string | undefined;
}>;
declare const handleAddComment: (input: AddCommentInput) => Promise<{
    number: number;
    commentId: number | null;
    error?: string | undefined;
}>;
declare const handleCreateIssue: (input: CreateIssueInput) => Promise<{
    repo: string | null;
    host: string | null;
    number: number | null;
    error?: string | undefined;
}>;
declare const handleInstallLabels: (input: InstallLabelsInput) => Promise<{
    host: string | null;
    repo: string | null;
    mode: "replace" | "merge" | null;
    created: string[];
    skipped: string[];
    removed: string[];
    error?: string | undefined;
}>;
/**
 * Registers all forge ticket RPC contracts on any plugin server context.
 * Handles open-issues, search-issues, context, issue-detail, set-label, add-comment, create-issue.
 */
declare function registerTicketHandlers(server: HandleableServerContext, options?: TicketHandlerOptions): TicketHandlers;

declare class ScopedStorageViolationError extends Error {
    readonly code = "ERR_SCOPED_STORAGE_VIOLATION";
    readonly attemptedPath: string;
    readonly allowedRoots: string[];
    constructor(message: string, attemptedPath: string, allowedRoots: string[]);
}
interface InstallStorageGuardOptions {
    pluginId: string;
    namespace?: string;
    baseDir?: string;
    allowTmp?: boolean;
    mode?: "enforce" | "warn";
    onViolation?: (violation: {
        path: string;
        operation: string;
        allowedRoots: string[];
    }) => void;
}
declare function installStorageGuard(options: InstallStorageGuardOptions): () => void;

/**
 * Raw usage structure as emitted by various Paseo agent engines and providers.
 */
interface RawTurnUsage {
    inputTokens?: number;
    outputTokens?: number;
    cachedTokens?: number;
    cachedInputTokens?: number;
    reasoningTokens?: number;
    contextWindowUsedTokens?: number;
    contextWindowMaxTokens?: number;
    totalCostUsd?: number;
    /** Claude Code SDK nested iterations array */
    iterations?: Array<{
        input_tokens?: number;
        cache_creation_input_tokens?: number;
        cache_read_input_tokens?: number;
        output_tokens?: number;
    }>;
    /** OpenCode / ACP tokens object */
    tokens?: {
        input?: number;
        output?: number;
        reasoning?: number;
        cache_read?: number;
    };
    [key: string]: unknown;
}
interface RawTurnOutcome {
    kind: "completed" | "failed" | "canceled" | string;
    error?: {
        message: string;
        code?: string;
    };
    reason?: string;
    stopReason?: string;
}
interface RawTurnData {
    turnId?: string | null;
    agentId: string;
    repo?: string | null;
    role?: string | null;
    model?: string | null;
    provider?: string | null;
    outcome?: RawTurnOutcome;
    durationMs?: number;
    timeline?: readonly unknown[];
    liveUsage?: RawTurnUsage | null;
    gitBefore?: {
        insertions: number;
        deletions: number;
        filesChanged: number;
    } | null;
    gitAfter?: {
        insertions: number;
        deletions: number;
        filesChanged: number;
    } | null;
}
declare const NormalizedTurnTelemetrySchema: z.ZodObject<{
    turnId: z.ZodNullable<z.ZodString>;
    agentId: z.ZodString;
    repo: z.ZodNullable<z.ZodString>;
    role: z.ZodNullable<z.ZodString>;
    model: z.ZodNullable<z.ZodString>;
    provider: z.ZodNullable<z.ZodString>;
    timestamp: z.ZodString;
    durationMs: z.ZodNumber;
    inputTokens: z.ZodNumber;
    outputTokens: z.ZodNumber;
    cachedTokens: z.ZodNumber;
    reasoningTokens: z.ZodNumber;
    totalTokens: z.ZodNumber;
    tokensPerSecond: z.ZodNumber;
    contextUsedTokens: z.ZodNumber;
    contextMaxTokens: z.ZodNumber;
    contextUtilizationPct: z.ZodNumber;
    costUsd: z.ZodNumber;
    toolCallsCount: z.ZodNumber;
    toolErrorsCount: z.ZodNumber;
    finishReason: z.ZodString;
    stopReason: z.ZodOptional<z.ZodString>;
    errorMessage: z.ZodOptional<z.ZodString>;
    gitInsertions: z.ZodNumber;
    gitDeletions: z.ZodNumber;
    gitFilesChanged: z.ZodNumber;
    isInterrupted: z.ZodBoolean;
    isSubscriptionZeroCost: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
type NormalizedTurnTelemetry = z.infer<typeof NormalizedTurnTelemetrySchema>;
/**
 * Normalizes vendor/provider quirks into a canonical TurnTelemetry record:
 * - Claude nested iterations array accumulation
 * - OpenCode isolated reasoning tokens
 * - ACP asynchronous context meter readings
 * - Interrupted / canceled turn normalization (prevents division by zero)
 * - Subscription $0 cost normalization
 */
declare function normalizeTurnTelemetry(raw: RawTurnData, now?: number): NormalizedTurnTelemetry;
/**
 * 1. Front Desk Suitability Index (FDSI)
 * FDSI = Conversational Conciseness / (TTFT Latency * (Turn Locks + 1) * Token Burn Ratio)
 */
interface FDSIInput {
    conciseness: number;
    ttftLatencyMs: number;
    turnLocks: number;
    tokenBurnRatio: number;
}
declare function calculateFDSI(input: FDSIInput): number;
/**
 * 2. Worker Implementation ROI (Cost & Churn per Merged PR)
 * Worker ROI = (Net Deliverable Value / (Total Tokens * Wall Clock Time * (Rework Rounds + 1))) / ChurnRatio
 */
interface WorkerROIInput {
    netDeliverableValue: number;
    totalTokens: number;
    wallClockTimeMs: number;
    reworkRounds: number;
    linesAdded: number;
    linesDeleted: number;
    netChanges: number;
}
declare function calculateWorkerROI(input: WorkerROIInput): number;
/**
 * 3. Orchestrator Audit Vigilance Score
 * Vigilance = (Flaws Caught in Pre-Flight + False-Positive Claims Debunked) / Total PRs Audited
 */
interface OrchestratorVigilanceInput {
    flawsCaught: number;
    falsePositiveClaimsDebunked: number;
    totalPRsAudited: number;
}
declare function calculateOrchestratorVigilance(input: OrchestratorVigilanceInput): number;
/**
 * 4. Tool Thrashing / Loop Index
 * Frequency of non-zero exit codes (rc != 0) followed immediately by another command
 * without intervening file inspections or edits.
 */
interface ToolCallTrace {
    command?: string;
    exitCode?: number;
    isInspectionOrEdit?: boolean;
}
declare function calculateToolThrashingIndex(traces: readonly ToolCallTrace[]): number;
/**
 * 5. Context Decay & Amnesia Risk
 * Correlation between context utilization (> 75%) and subsequent turn failures, tool loops, or repetitive questions.
 */
interface ContextTurnTrace {
    contextUtilizationPct: number;
    failed: boolean;
    hasToolLoop?: boolean;
}
declare function calculateContextDecayRisk(turns: readonly ContextTurnTrace[]): number;
interface TurnTelemetryTapOptions {
    onRecord?: (record: NormalizedTurnTelemetry) => void | Promise<void>;
    onTurnStarted?: (event: any, context: any) => void;
    onTurnEnded?: (event: any, context: any) => void | Promise<void>;
    context?: any;
}
/**
 * Sets up in-process turn telemetry listeners on the Paseo plugin server (#933).
 */
declare function setupTurnTelemetryTap(server: any, options?: TurnTelemetryTapOptions): FeatureDisposer;
interface TimelineTelemetryFeatureOptions<TServerContext = any, TClientContext = any> extends TurnTelemetryTapOptions {
    id?: string;
    contracts?: Record<string, PluginRpcContract>;
    serverTap?: (server: TServerContext) => FeatureDisposer | void;
    clientRenderer?: (client: TClientContext) => FeatureDisposer | void;
}
/**
 * Creates a reusable FeatureModule for timeline telemetry (#933).
 */
declare function createTimelineTelemetryFeature<TServerContext = any, TClientContext = any>(options?: TimelineTelemetryFeatureOptions<TServerContext, TClientContext>): FeatureModule<TServerContext, TClientContext>;

export { type AgentCreateInjectionConfig, type AgentCreateInjectionRequest, type AgentIdentity, type AgentIdentityOptions, BEACON_COLORS, type BeaconBlinkHandle, type BeaconBlinkOptions, type BeaconClearOptions, type BeaconClearResult, type BeaconColor, type BeaconDaemonClient, type BeaconLabelState, type BeaconSetOptions, type BeaconSetResult, type ContextTurnTrace, type CpuCoreMetrics, CpuSampler, CustomPillPoller, type CustomPillPollerOptions, type CustomPillsFeatureOptions, DEFAULT_BEACON_LABEL_PREFIX, DEFAULT_NAMESPACE_README, type FDSIInput, ForgeClient, type ForgeClientOptions, ForgeGuard, type ForgejoComment, type ForgejoIssueDetail, type ForgejoLabel, type GuardLogLevel, type GuardedRpcHandler, type HandleableServerContext, type InstallStorageGuardOptions, type ListPluginsOptions, type LogLevel, type LoopWatchdogOptions, McpConfigPaths, type McpConfigTarget, type McpHttpInjectionConfig, type McpInjectionConfig, type McpInjectionFilter, type McpInjectionHookHandler, type McpInjectionServer, type McpMutationResult, type McpServerConfig, type McpSseInjectionConfig, type McpStdioInjectionConfig, NEGATIVE_PROBE_TTL_MS, type NormalizedTurnTelemetry, NormalizedTurnTelemetrySchema, type OrchestratorVigilanceInput, type PaseoPluginInfo, type PaseoPluginsSurface, type PeriodicTaskHandle, type PeriodicTaskOptions, type PingHostOptions, type PluginLogger, type PluginLoggerOptions, type PluginPresence, type PluginQueryOptions, type PluginRegistryContext, type PluginStatusFilter, PluginStorage, type PluginStorageOptions, type RawTurnData, type RawTurnOutcome, type RawTurnUsage, type RedactOptions, type RegisterMcpInjectionOptions, type RegisterSettingsRpcOptions, type RemoveMcpServerOptions, type ResolveVersionOptions, type RpcGuardOptions, type SafeSpawnOptions, type SafeSpawnResult, ScopedStorageViolationError, type ServerResolveFeatureDependenciesOptions, type SharedPluginSettings, type SharedPluginSettingsOptions, type SharedSettingsListener, type StampVersionOptions, type StorageStats, type SystemMetrics, type TicketHandlerOptions, type TicketHandlers, type TimelineTelemetryFeatureOptions, type ToolCallTrace, type TurnTelemetryTapOptions, type UpsertMcpServerOptions, type WorkerROIInput, WorkspaceBeacon, type WorkspaceBeaconOptions, type WorkspaceTitleHandle, calculateContextDecayRisk, calculateFDSI, calculateOrchestratorVigilance, calculateToolThrashingIndex, calculateWorkerROI, clearPluginCache, createCustomPillsFeature, createLoopWatchdog, createPeriodicTask, createPluginLogger, createSettingsHandlers, createSharedPluginSettings, createTicketHandlers, createTimelineTelemetryFeature, createWorkspaceBeacon, discoverCustomPillConfigs, expandPath, findAvailablePort, getAgentIdentity, getMcpServer, getPluginInfo, getSystemMetrics, gitOriginForDirectory, guardRpcHandler, handleAddComment, handleCreateIssue, handleForgeContext, handleInstallLabels, handleIssueDetail, handleOpenIssues, handleSearchIssues, handleSetLabel, installStorageGuard, isPluginEnabled, isPluginInstalled, isPluginRunning, isPortOpen, isProductionEnv, listPlugins, normalizeBeaconColor, normalizeTurnTelemetry, parseGitDirPointer, parseJsonc, parseOriginUrl, pingHost, redactSecrets, registerMcpInjection, registerSettingsRpc, registerTicketHandlers, removeMcpServer, resolveBeaconLabelName, resolveDefaultForgeHost, resolveDefaultMinLevel, resolveFeatureDependencies, resolveForgeToken, resolveHostHome, resolveMinLevelFromEnv, resolvePaseoHome, resolvePluginVersion, safeExec, safeSpawn, setupTurnTelemetryTap, stampVersion, storedForgeSelection, stripJsonComments, tryParseJsonc, upsertMcpServer };
