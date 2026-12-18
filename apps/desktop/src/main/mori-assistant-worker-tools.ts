import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { type WorkerResource, workerResources } from "../shared/assistant-subtask";
import { requiresBrowserOpenApproval } from "../shared/browser";
import type { MoriAssistantSettings } from "../shared/mori-assistant";
import type { MoriAssistantDeps } from "./mori-assistant-service";
import type { AssistantTool } from "./mori-assistant-session";
import type { WorkerEvents } from "./mori-assistant-subtasks";
import { agentBrowserToolRequiresTabId } from "./agent-browser-core-tools";
import { isMoriComputerAction } from "./mori-computer-use";

// The main process owns desktop input across all assistants. Never hold a lock while asking for approval.
const tails = new Map<string, Promise<void>>();
export async function withAssistantResource<T>(
  key: string,
  signal: AbortSignal,
  action: () => Promise<T>,
  waiting?: () => void,
): Promise<T> {
  signal.throwIfAborted();
  const before = tails.get(key);
  if (before) waiting?.();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = (before ?? Promise.resolve()).then(() => gate);
  tails.set(key, tail);
  let abort!: () => void;
  try {
    if (before)
      await Promise.race([
        before,
        new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
        }),
      ]);
    signal.throwIfAborted();
    return await action();
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    release();
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
  }
}

export function requestedResources(input: unknown, settings: MoriAssistantSettings, deps: MoriAssistantDeps) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.some((x) => !workerResources.includes(x)))
    throw new Error("分身工具范围无效。");
  const resources = [...new Set<WorkerResource>(input)];
  if (
    resources.includes("browser") &&
    (!settings.builtInBrowserEnabled ||
      !deps.callBrowserTool ||
      deps.browserSettings?.().agentIntegrationEnabled === false)
  )
    throw new Error("当前助理未启用浏览器。");
  if (
    resources.includes("computer") &&
    (!settings.computerUseEnabled ||
      !deps.computerUse.status().enabled ||
      !deps.computerUse.status().available)
  )
    throw new Error("当前助理未启用电脑操作或系统权限不足。");
  if (resources.includes("mcp") && !settings.mcpServerIds.length)
    throw new Error("当前助理未勾选 MCP 服务。");
  return resources;
}

const outputTool: AssistantTool = {
  name: "mori_write_subtask_file",
  description: "在助理的分身成果目录新建文本文件，文件名只允许 .md、.txt、.json、.csv，禁止覆盖。",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string" }, content: { type: "string" } },
    required: ["name", "content"],
    additionalProperties: false,
  },
};

export async function writeSubtaskFile(dir: string, name: string, content: unknown, signal: AbortSignal) {
  if (
    name.includes(":") ||
    !/^[^./\\\p{Cc}][^/\\\p{Cc}]{0,119}\.(md|txt|json|csv)$/iu.test(name) ||
    typeof content !== "string" ||
    !content ||
    Buffer.byteLength(content) > 2_000_000
  )
    throw new Error("请提供安全的单个文本文件名和不超过 2 MB 的内容。");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory()) throw new Error("分身成果目录无效。");
  const file = path.join(dir, name);
  return withAssistantResource("file:" + file.normalize("NFC").toLowerCase(), signal, async () => {
    const tmp = path.join(dir, "." + randomUUID());
    try {
      await writeFile(tmp, content, { flag: "wx", mode: 0o600, signal });
      signal.throwIfAborted();
      await link(tmp, file);
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error("同名成果已存在，请使用其他文件名。");
      throw error;
    } finally {
      await unlink(tmp).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  });
}

const browserAllowed = new Set(
  [
    "tab_new",
    "tab_close",
    "open",
    "read",
    "snapshot",
    "back",
    "forward",
    "reload",
    "get_text",
    "get_url",
    "get_title",
    "scroll",
    "wait_ms",
    "wait_for_selector",
    "wait_for_text",
    "wait_for_load",
    "click",
    "fill",
    "type",
    "press",
    "select",
    "check",
    "uncheck",
  ].map((name) => "agent_browser_" + name),
);
const browserWrites = new Set(
  ["click", "fill", "type", "press", "select", "check", "uncheck"].map((name) => "agent_browser_" + name),
);

export function workerToolAccess(opts: {
  deps: MoriAssistantDeps;
  settings: () => MoriAssistantSettings;
  resources: WorkerResource[];
  mcpIds: string[];
  scopeId: string;
  key: string;
  outputDir: string;
  events: WorkerEvents;
  viewScreenshot(path: string, prompt: string, signal: AbortSignal): Promise<Record<string, unknown>>;
  inherited?: boolean;
  browser: AssistantTool[];
  tools: AssistantTool[];
}) {
  const { deps, settings, resources, scopeId, key, events } = opts;
  const tabs = new Set<string>();
  const tools = [
    ...(resources.includes("browser") ? opts.browser.filter((t) => opts.inherited || browserAllowed.has(t.name)) : []),
    ...opts.tools.filter(
      (t) =>
        (resources.includes("mcp") && t.name.startsWith("mori_mcp_")) ||
        (resources.includes("computer") && t.name.startsWith("mori_computer_")),
    ),
    ...(resources.includes("files") ? [outputTool] : []),
  ];
  const check = (resource: WorkerResource, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!settings().enabled || !resources.includes(resource)) throw new Error("分身授权已失效。");
    requestedResources([resource], settings(), deps);
  };
  const call = async (
    name: string, args: Record<string, unknown>, signal: AbortSignal, resolveArgs = () => args,
  ) => {
    if (!tools.some((t) => t.name === name)) throw new Error("分身没有此工具的权限。");
    const target = typeof args.name === "string" ? args.name.trim() : "";
    const approve = async (title: string, details: unknown) => {
      if ((await events.ask(title, signal, JSON.stringify(details, null, 2))) !== "允许")
        throw new Error("主人拒绝了分身操作。");
      signal.throwIfAborted();
    };
    const wait = () => events.activity("等待共享资源");
    if (name === outputTool.name) {
      check("files", signal);
      const file = await writeSubtaskFile(opts.outputDir, target, args.content, signal);
      events.file(file);
      return { name: target };
    }
    if (name.startsWith("agent_browser_")) {
      check("browser", signal);
      const newTab = name === "agent_browser_tab_new";
      const id = typeof args.tabId === "string" ? args.tabId.trim() : "";
      if (agentBrowserToolRequiresTabId(name) && !tabs.has(id)) throw new Error("请先新建分身专用标签页，不能操作其他会话的页面。");
      const needsApproval = () =>
        (deps.browserSettings?.().openApprovalMode === "always_ask" && requiresBrowserOpenApproval(name)) ||
        browserWrites.has(name) || name === "agent_browser_eval";
      const approved = needsApproval();
      if (approved) await approve("允许分身操作浏览器吗？", { name, args });
      return withAssistantResource(
        "browser:" + scopeId + ":" + id,
        signal,
        async () => {
          check("browser", signal);
          if (!approved && needsApproval()) throw new Error("浏览器审批设置已变更，请重新请求操作。");
          if (agentBrowserToolRequiresTabId(name) && !tabs.has(id)) throw new Error("分身标签页已关闭。");
          const resolved = resolveArgs();
          if (agentBrowserToolRequiresTabId(name) && resolved.tabId !== args.tabId)
            throw new Error("不能替换分身专用标签页编号。");
          const result = await deps.callBrowserTool!(name, resolved, signal, events.signal, scopeId);
          if (name === "agent_browser_tab_list") {
            // The browser host lists all assistant tabs as "[id] URL". Expose only this run's tabs.
            const own = result.split("\n").filter(line => {
              const tab = /^\[([^\]]+)\] /.exec(line)?.[1];
              return tab && tabs.has(tab);
            });
            return own.length ? own.join("\n") : "(no tabs)";
          }
          if (newTab) {
            const tab = JSON.parse(result).tabId;
            if (typeof tab !== "string" || !tab) throw new Error("新建标签页没有返回可核验的编号。");
            tabs.add(tab);
          } else if (name === "agent_browser_tab_close") tabs.delete(id);
          return result;
        },
        wait,
      );
    }
    const input = args.arguments ?? {};
    if (typeof input !== "object" || Array.isArray(input)) throw new Error("工具参数必须是对象。");
    if (name.startsWith("mori_computer_")) {
      check("computer", signal);
      if (name === "mori_computer_tools") return { ...deps.computerUse.status(), ...(await deps.computerUse.listTools(signal)) };
      if (name === "mori_computer_view")
        return opts.viewScreenshot(String(args.path), String(args.prompt), signal);
      const needsApproval = () =>
        isMoriComputerAction(target) && deps.computerUse.status().actionApprovalMode === "always_ask";
      const approved = needsApproval();
      if (approved) await approve("允许分身操作电脑吗？", { name: target, arguments: input });
      return withAssistantResource(
        "desktop",
        signal,
        async () => {
          check("computer", signal);
          if (!approved && needsApproval()) throw new Error("电脑审批设置已变更，请重新请求操作。");
          return deps.computerUse.callTool(key, target, (resolveArgs().arguments ?? {}) as Record<string, unknown>, signal);
        },
        wait,
      );
    }
    const ids = () => opts.mcpIds.filter((id) => settings().mcpServerIds.includes(id));
    check("mcp", signal);
    if (name === "mori_mcp_search_tools")
      return deps.mcp.search(key, ids(), String(args.query ?? ""), signal);
    const tool = deps.mcp.approvalTarget(ids(), target);
    const approved = settings().mcpApprovalModes[tool.serverId] !== "always_allow";
    if (approved) await approve("允许分身调用 " + target + " 吗？", input);
    return withAssistantResource(
      "mcp:" + tool.serverId,
      signal,
      async () => {
        check("mcp", signal);
        if (!approved && settings().mcpApprovalModes[tool.serverId] !== "always_allow")
          throw new Error("MCP 审批设置已变更，请重新请求操作。");
        return deps.mcp.call(key, ids(), target, (resolveArgs().arguments ?? {}) as Record<string, unknown>, tool, signal);
      },
      wait,
    );
  };
  return { tools, call };
}
