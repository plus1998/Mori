import { expect, test } from "bun:test";
import fs from "node:fs";

const indexSource = fs.readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
const runSource = fs.readFileSync(new URL("../src/main/acp-runtime-run.ts", import.meta.url), "utf8");

/**
 * The body of a top-level declaration.
 *
 * These assertions are about which statements a function contains, not about how many
 * characters they occupy: a fixed character window fails the moment the file is
 * reformatted (it did, at 1800 vs 1817) and says nothing about the behaviour that changed.
 */
function declarationBody(source: string, declaration: string): string {
  const start = source.indexOf(declaration);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + declaration.length);
  const next = rest.search(/\n(?:export )?(?:async )?function |\n\/\*\*/);
  return next === -1 ? rest : rest.slice(0, next);
}

test("ACP runtime injects only the thread's Mori MCP Hub into Antigravity", () => {
  const body = declarationBody(indexSource, "function acpRuntimeOrchestrationDeps");
  const resources = body.split("resolveAcpMcpResources:")[1]?.split("resolveAcpPlanContinuePrompt:")[0];
  expect(resources).toContain("resolvePiSessionResourcesForThread");
  expect(resources).toContain("includeImageView: false");
  expect(resources).not.toContain("includeIntegratedWebSearch");
  expect(resources).not.toContain("ECO_WEB_SEARCH_MCP_SERVER");
  expect(resources).toContain("prepared.mcpServers[MORI_MCP_HUB_SERVER]");
  expect(resources).toContain("toAcpMcpServers({ [MORI_MCP_HUB_SERVER]: hub })");
  expect(resources).toContain("toAcpMcpServers(prepared.mcpServers)");
  expect(body).toContain("antigravityAccounts.runtime(id, proxyEnv, generation, { processPerSession: true, skillSession })");
});

test("shared PI/ACP session resource builder and ACP permission handler do not expose Mori integrated web search", () => {
  const resourcesBody = declarationBody(indexSource, "async function resolvePiSessionResourcesForThread");
  expect(resourcesBody).not.toContain("includeIntegratedWebSearch");
  expect(resourcesBody).not.toContain("integratedWebSearchGateway");
  expect(resourcesBody).not.toContain("ECO_WEB_SEARCH_MCP_SERVER");

  const acpDepsBody = declarationBody(indexSource, "function acpRuntimeOrchestrationDeps");
  const permissionHandler = acpDepsBody.split("resolveAcpPermissionHandler:")[1]?.split("hasStoredPendingPlan:")[0];
  expect(permissionHandler).toBeDefined();
  expect(permissionHandler).not.toContain("getWebSearchApprovalMode");
});

test("ACP continuation persists Composer runtime config before the next Grok session/load", () => {
  const body = declarationBody(indexSource, "async function startAcpThreadContinuation");
  expect(body).toContain("runtimeConfigInput");
  expect(body).toContain("saveThreadRuntimeConfig");
  expect(body).toContain("normalizeThreadRuntimeConfig");
});

test("ACP run wires Eco permission handler onto the driver", () => {
  expect(indexSource).toContain("resolveAcpPermissionHandler:");
  expect(indexSource).toContain("createAcpPermissionHandler");
  expect(indexSource).toContain('reviewThreadToolApproval(threadId, request, tool, "acp")');
  expect(indexSource).toContain("log: (phase, payload) => logUpstream(phase, payload)");
  expect(runSource).toContain("resolveAcpPermissionHandler");
  expect(runSource).toContain("onRequestPermission");
  expect(runSource).not.toContain("bashReviewMode");
});

test("ACP running threads can still change bashReviewMode via the shared busy-run policy", () => {
  const start = indexSource.indexOf("IPC_CHANNELS.threadUpdateRuntimeConfig");
  const end = indexSource.indexOf("\n  registerDesktopCommand(", start + 1);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const slice = indexSource.slice(start, end);
  expect(slice).toContain("resolveBusyThreadRuntimeConfigUpdate");
  expect(slice).not.toMatch(
    /coreKind === "acp"[\s\S]{0,180}status === "running"[\s\S]{0,180}请等待当前运行结束后再修改配置/,
  );
});

test("runtime-config updates that only touch mid-run-safe fields keep the locked snapshot", () => {
  const start = indexSource.indexOf("IPC_CHANNELS.threadUpdateRuntimeConfig");
  const end = indexSource.indexOf("\n  registerDesktopCommand(", start + 1);
  expect(end).toBeGreaterThan(start);
  const slice = indexSource.slice(start, end);
  // bashReviewMode + auxiliary / approval / vision selections are re-read per request,
  // so they patch the stored config instead of rematerializing the session snapshot.
  expect(slice).toContain("isBusyMutableOnlyRuntimeConfigUpdate(existing, incoming)");
  expect(slice).toContain("applyBusyMutableRuntimeConfigFields(existing, incoming)");
  expect(slice).toContain("isBusyMutableOnlyRuntimeConfigUpdate(existing, runtimeConfig)");
});

test("ACP processes are exposed in IPC and invalidated when account proxy settings change", () => {
  expect(indexSource).toContain("IPC_CHANNELS.acpProcessList");
  expect(indexSource).toContain("IPC_CHANNELS.acpProcessStop");
  expect(indexSource).toContain('invalidateAcpAccountProcesses("antigravity", id)');
  expect(indexSource).toContain('invalidateAcpAccountProcesses("grok", account.id)');
  expect(indexSource).toContain('invalidateAcpAccountProcesses("grok", payload.id)');
  expect(runSource).toContain("idleTimeoutMs: ACP_PROCESS_IDLE_TIMEOUT_MS");
});
