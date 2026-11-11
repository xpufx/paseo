import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  uppidiIssuesContract,
  uppidiHookStatusContract,
  uppidiHookInfoContract,
  uppidiHookQueuesContract,
  uppidiHookPauseContract,
  uppidiHookResumeContract,
  uppidiHookDrainContract,
  uppidiHookServiceStatusContract,
  uppidiHookServiceActionContract,
  uppidiHookConfigureContract,
  uppidiHookLogTailContract,
  uppidiRoleModelsContract,
  uppidiSetRoleModelContract,
  uppidiFleetAlertsContract,
  uppidiSkillsContract,
  uppidiSetSkillContract,
  uppidiRunnersContract,
  uppidiFleetScaleHostContract,
  uppidiFleetDrainHostContract,
  uppidiFleetMetricsContract,
  uppidiArchiveAgentContract,
  uppidiArchiveInactiveAgentsContract,
  uppidiCreateFrontDeskContract,
  uppidiReplaceFrontDeskContract,
  uppidiAddOrchestratorContract,
  uppidiReplaceOrchestratorContract,
  uppidiToggleRepoPauseContract,
  uppidiToggleRepoAutomationTierContract,
  uppidiReposContract,
  uppidiEnrollRepoContract,
  uppidiUnenrollRepoContract,
  uppidiFleetSettingsContract,
  uppidiFleetTeardownContract,
  uppidiFleetToolListContract,
  uppidiFleetToolExecuteContract,
  uppidiFleetResetStateContract,
  uppidiFleetHaltContract,
  uppidiFleetResumeContract,
  uppidiFleetSetModeContract,
  uppidiRotateRoleContract,
  uppidiRotationStatusContract,
  uppidiSetRotationPolicyContract,
  uppidiFrontDeskActivityContract,
  uppidiFrontDeskPromptContract,
  uppidiTransitionIssueContract,
  uppidiAuditRecordContract,
  uppidiAuditCheckContract,
  uppidiAuditSummaryContract,
  uppidiModelTelemetryQueryContract,
  uppidiTokenUsageQueryContract,
  forgeActionRunsContract,
  uppidiPlaybooksContract,
  uppidiSetPlaybookContract,
  uppidiEvaluateTransitionContract,
  uppidiPlaybookMetricsContract,
} from "./shared/contracts.js";
import { handleUppidiIssues, handleUppidiTransitionIssue } from "./server/issues.js";
import {
  handleUppidiRepos,
  handleUppidiEnrollRepo,
  handleUppidiUnenrollRepo,
} from "./server/repos.js";
import {
  handleHookStatus,
  handleHookInfo,
  handleHookQueues,
  handleHookPause,
  handleHookResume,
  handleHookDrain,
  handleHookServiceStatus,
  handleHookServiceAction,
  handleHookConfigure,
  handleHookLogTail,
} from "./server/hook.js";
import {
  handleUppidiAgents,
  handleUppidiArchiveAgent,
  handleUppidiArchiveInactiveAgents,
  handleUppidiCreateFrontDesk,
  handleUppidiReplaceFrontDesk,
  handleUppidiAddOrchestrator,
  handleUppidiReplaceOrchestrator,
  handleUppidiToggleRepoPause,
  handleUppidiToggleRepoAutomationTier,
  handleFleetTeardown,
  handleFleetResetState,
  handleFleetHalt,
  handleFleetResume,
  handleFleetSetMode,
  handleUppidiFrontDeskActivity,
  handleUppidiFrontDeskPrompt,
} from "./server/agents.js";

import { handleUppidiRoleModels, handleUppidiSetRoleModel } from "./server/role-models.js";
import { handleUppidiSkills, handleUppidiSetSkill } from "./server/skills.js";
import { handleUppidiRunners } from "./server/runners.js";
import { handleUppidiFleetScaleHost, handleUppidiFleetDrainHost } from "./server/runners.js";
import { handleUppidiFleetMetrics } from "./server/metrics.js";
import {
  handleUppidiAuditRecord,
  handleUppidiAuditCheck,
  handleUppidiAuditSummary,
} from "./server/audit-receipts.js";
import {
  handleUppidiPlaybooks,
  handleUppidiSetPlaybook,
  handleUppidiEvaluateTransition,
  handleUppidiPlaybookMetrics,
} from "./server/playbooks.js";
import {
  handleUppidiModelTelemetryQuery,
  handleUppidiTokenUsageQuery,
  setupTelemetryTap,
} from "./server/telemetry.js";
import { handleFleetToolList, handleFleetToolExecute } from "./server/mcp.js";
import { handleForgeActionRuns } from "./server/actions.js";
import {
  HookRouter,
  startHookRouter,
  getActiveHookRouter,
  setActivePaseo,
  handleUppidiFleetAlerts,
  handleUppidiRotateRole,
  handleUppidiRotationStatus,
  handleUppidiSetRotationPolicy,
} from "./server/hook-router.js";
import {
  createPluginLogger,
  registerSettingsRpc,
  registerTicketHandlers,
  installStorageGuard,
  createTimelineTelemetryFeature,
} from "paseo-plugin-helper/server";
import { registerFleetMcpInjection, registerHookRouterEnvInjection } from "./server/mcp-injection.js";
export { registerHookRouterEnvInjection };
import { fleetRosterContract } from "@xpufx/backend-fleet/shared";
import { getUppidiFleetSettingsStorage } from "./server/settings.js";
import { PLUGIN_VERSION } from "./shared/version.js";
import { HELPER_VERSION, HELPER_SERVED_FROM } from "./shared/helper-version.js";

// The checkout revision both the plugin and the resolved helper were read from.
// `PLUGIN_VERSION` is generated as `<plugin version>+<git sha>` by the helper's
// own stampVersion, so this is that sha and nothing invented here.
const PLUGIN_REVISION = PLUGIN_VERSION.split("+")[1] ?? "unstamped";

// #633: this plugin serves the helper straight out of the checkout it was
// installed from, so nothing travelled with it to be compared against. The
// banner names both halves of the identity in one line the daemon log already
// carries, and doctor:live parses the same tag. A stale daemon therefore has a
// distinguishable load line instead of a reload that looks like it worked.
const log = createPluginLogger("uppidi-fleet", {
  version: PLUGIN_VERSION,
  meta: {
    helper: HELPER_VERSION,
    resolution: HELPER_SERVED_FROM,
    revision: PLUGIN_REVISION,
  },
});

export default function contribute(server: PluginServerContext) {
  // #1186, #1423: install storage guard to ensure all fleet writes stay inside scoped storage
  const uninstallStorageGuard = installStorageGuard({
    pluginId: "uppidi-fleet",
    namespace: "plugin-data/xpufx",
    allowTmp: true,
    mode: "enforce",
  });

  if ((server as any)?.paseo) {
    HookRouter.setActivePaseo((server as any).paseo);
  }

  // Intercept RPC execution to ensure context.paseo is captured immediately
  // and forwarded to HookRouter.setActivePaseo (#1170).
  const origHandle = server.handle.bind(server);
  server.handle = ((contract: any, handler: any) => {
    return origHandle(contract, async (input: any, context: any) => {
      if (context?.paseo) {
        HookRouter.setActivePaseo(context.paseo);
      }
      return handler(input, context);
    });
  }) as any;

  registerTicketHandlers(server);
  server.handle(uppidiIssuesContract, handleUppidiIssues);
  server.handle(uppidiTransitionIssueContract, handleUppidiTransitionIssue);
  server.handle(uppidiHookStatusContract, handleHookStatus);
  server.handle(uppidiHookInfoContract, handleHookInfo);
  server.handle(uppidiHookQueuesContract, handleHookQueues);
  server.handle(uppidiHookPauseContract, handleHookPause);
  server.handle(uppidiHookResumeContract, handleHookResume);
  server.handle(uppidiHookDrainContract, handleHookDrain);
  server.handle(uppidiHookServiceStatusContract, handleHookServiceStatus);
  server.handle(uppidiHookServiceActionContract, handleHookServiceAction);
  server.handle(uppidiHookConfigureContract, handleHookConfigure);
  server.handle(uppidiHookLogTailContract, handleHookLogTail);
  server.handle(fleetRosterContract as any, handleUppidiAgents);
  server.handle(uppidiRoleModelsContract, handleUppidiRoleModels);
  server.handle(uppidiSetRoleModelContract, handleUppidiSetRoleModel);
  server.handle(uppidiFleetAlertsContract, handleUppidiFleetAlerts);
  server.handle(uppidiRotateRoleContract, handleUppidiRotateRole);
  server.handle(uppidiRotationStatusContract, handleUppidiRotationStatus);
  server.handle(uppidiSetRotationPolicyContract, handleUppidiSetRotationPolicy);
  server.handle(uppidiSkillsContract, handleUppidiSkills);
  server.handle(uppidiSetSkillContract, handleUppidiSetSkill);
  server.handle(uppidiRunnersContract, handleUppidiRunners);
  server.handle(uppidiFleetScaleHostContract, handleUppidiFleetScaleHost);
  server.handle(uppidiFleetDrainHostContract, handleUppidiFleetDrainHost);
  server.handle(uppidiFleetMetricsContract, handleUppidiFleetMetrics);
  server.handle(uppidiArchiveAgentContract, handleUppidiArchiveAgent);
  server.handle(uppidiArchiveInactiveAgentsContract, handleUppidiArchiveInactiveAgents);
  server.handle(uppidiCreateFrontDeskContract, handleUppidiCreateFrontDesk);
  server.handle(uppidiReplaceFrontDeskContract, handleUppidiReplaceFrontDesk);
  server.handle(uppidiAddOrchestratorContract, handleUppidiAddOrchestrator);
  server.handle(uppidiReplaceOrchestratorContract, handleUppidiReplaceOrchestrator);
  server.handle(uppidiToggleRepoPauseContract, handleUppidiToggleRepoPause);
  server.handle(uppidiToggleRepoAutomationTierContract, handleUppidiToggleRepoAutomationTier);
  server.handle(uppidiReposContract, handleUppidiRepos);
  server.handle(uppidiEnrollRepoContract, handleUppidiEnrollRepo);
  server.handle(uppidiUnenrollRepoContract, handleUppidiUnenrollRepo);
  server.handle(uppidiFleetTeardownContract, handleFleetTeardown);
  server.handle(uppidiFleetResetStateContract, handleFleetResetState);
  server.handle(uppidiFleetHaltContract, handleFleetHalt);
  server.handle(uppidiFleetResumeContract, handleFleetResume);
  server.handle(uppidiFleetSetModeContract, handleFleetSetMode);
  server.handle(uppidiFleetToolListContract, handleFleetToolList);
  server.handle(uppidiFleetToolExecuteContract, handleFleetToolExecute);
  server.handle(uppidiFrontDeskActivityContract, handleUppidiFrontDeskActivity);
  server.handle(uppidiFrontDeskPromptContract, handleUppidiFrontDeskPrompt);
  server.handle(uppidiAuditRecordContract, handleUppidiAuditRecord);
  server.handle(uppidiAuditCheckContract, handleUppidiAuditCheck);
  server.handle(uppidiAuditSummaryContract, handleUppidiAuditSummary);
  server.handle(uppidiModelTelemetryQueryContract, handleUppidiModelTelemetryQuery);
  server.handle(uppidiTokenUsageQueryContract, handleUppidiTokenUsageQuery);
  server.handle(forgeActionRunsContract, handleForgeActionRuns);
  server.handle(uppidiPlaybooksContract, handleUppidiPlaybooks);
  server.handle(uppidiSetPlaybookContract, handleUppidiSetPlaybook);
  server.handle(uppidiEvaluateTransitionContract, handleUppidiEvaluateTransition);
  server.handle(uppidiPlaybookMetricsContract, handleUppidiPlaybookMetrics);

  const settingsStorage = getUppidiFleetSettingsStorage();
  registerSettingsRpc(server, uppidiFleetSettingsContract, settingsStorage, {
    onUpdate: async (next, prev) => {
      if (next.hookHost !== prev?.hookHost || next.hookPort !== prev?.hookPort) {
        const router = getActiveHookRouter();
        if (router) {
          await router.configure({
            host: next.hookHost,
            port: next.hookPort,
            restart: true,
          });
        }
      }
    },
    onReset: async (defaults, prev) => {
      if (defaults.hookHost !== prev?.hookHost || defaults.hookPort !== prev?.hookPort) {
        const router = getActiveHookRouter();
        if (router) {
          await router.configure({
            host: defaults.hookHost,
            port: defaults.hookPort,
            restart: true,
          });
        }
      }
    },
  });

  const fleetTelemetryFeature = createTimelineTelemetryFeature<PluginServerContext>({
    id: "uppidi-fleet-timeline-telemetry",
    contracts: {
      query: uppidiModelTelemetryQueryContract as any,
      tokenUsageQuery: uppidiTokenUsageQueryContract as any,
    },
    serverTap: (srv) => setupTelemetryTap(srv),
  });

  const stopHookRouter = startHookRouter(server);
  const stopTelemetryTap = fleetTelemetryFeature.contributeServer?.(server);

  log.info("Serving paseo-plugin-helper from the checkout this plugin was installed from", {
    helper: HELPER_VERSION,
    resolution: HELPER_SERVED_FROM,
    revision: PLUGIN_REVISION,
    expectationCheck: "scripts/doctor-live.mjs + scripts/helper-resolution.test.mjs",
  });

  // #1020: register MCP injection hook — reads PASEO_FLEET_ROLE from env,
  // strips it, and injects per-class MCP servers into agent sessions.
  const mcpInjectionStop = registerFleetMcpInjection(server, {
    enabled: settingsStorage.read()?.mcpInjection?.enabled ?? false,
    profiles: settingsStorage.read()?.mcpInjection?.profiles ?? {},
  });

  // #1398: register HOOK_ROUTER_BASE_URL environment injection hook
  const envInjectionStop = registerHookRouterEnvInjection(server, () => settingsStorage.read());

  return () => {
    log.info("Unloading; disposing hook router, telemetry tap, and MCP injection");
    uninstallStorageGuard();
    if (stopTelemetryTap) void stopTelemetryTap();
    void stopHookRouter();
    mcpInjectionStop();
    envInjectionStop();
  };
}
