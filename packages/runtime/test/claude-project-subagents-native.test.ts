import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeAgentSdkDriver } from "../src/claude-agent-sdk";
import type { AgentRuntimeRunInput } from "../src";

test.skipIf(process.env.ECO_CLAUDE_PROJECT_NATIVE_TEST !== "1")(
  "Claude project roster: native delegation, read-only policy, cancellation and same-session all-off",
  async () => {
    const workspace = mkdtempSync(path.join(os.tmpdir(), "eco-claude-child-compact-"));
    writeFileSync(path.join(workspace, "fixture.txt"), "Local read-only fixture.");
    mkdirSync(path.join(workspace,".claude/agents"),{recursive:true});
    writeFileSync(path.join(workspace,".claude/agents/project_unused.md"),"---\nname: project_unused\ndescription: Project fixture\n---\nRead fixture.");
    let native = false;
    const nativeModels: string[] = [];
    let allOff = false;
    let selectedReviewerModel = "eco-small";
    let stopping = false;
    let stopController: AbortController | undefined;
    let stopRequestSeen = false;
    let mainCalls = 0;
    const branchesInFlight = new Set<string>();
    let releaseBoth!: () => void;
    const bothChildrenReachedUpstream = new Promise<void>((resolve) => { releaseBoth = resolve; });
    let overlapped = false;
    const requests: Array<{ model: string; historyBefore: boolean; tools: string[]; message: string; systemText: string; userText: string }> = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname.endsWith("count_tokens")) return Response.json({ input_tokens: 100 });
        if (pathname !== "/v1/messages") return Response.json({ error: "non-fixture route" }, { status: 404 });
        const body = (await request.json()) as {
          model: string;
          stream?: boolean;
          messages?: unknown[];
          system?: unknown; tools?: Array<{name:string}>;
        };
        const text = JSON.stringify(body.messages ?? []) + JSON.stringify(body.system);
        requests.push({ model: body.model, historyBefore: text.includes("FIRST_MARKER"), tools: (body.tools ?? []).map(tool => tool.name), message: text, systemText: JSON.stringify(body.system) ?? "", userText: JSON.stringify(body.messages) });
        const nativeChild = native && request.headers.get("x-claude-code-request-class") === "subagent";
        if (nativeChild) nativeModels.push(body.model);
        const child = nativeChild || body.model === selectedReviewerModel;
        if (stopping && child) {
          stopRequestSeen = true;
          setTimeout(() => stopController?.abort(), 20);
          return new Response(new ReadableStream({start(controller) {
            controller.enqueue(new TextEncoder().encode(": waiting\n\n"));
          }}), { headers: {"content-type":"text/event-stream"} });
        }
        let block:
          | { type: "text"; text: string }
          | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };
        if (child) {
          const branch = /FIXTURE_BRANCH_[12]/.exec(text)?.[0];
          if (branch && !text.includes("fixture-write-checked")) {
            branchesInFlight.add(branch);
            if (branchesInFlight.size === 2) {
              overlapped = true;
              releaseBoth();
            }
            let timeout: ReturnType<typeof setTimeout> | undefined;
            try {
              await Promise.race([bothChildrenReachedUpstream, new Promise<void>((resolve) => {
                timeout = setTimeout(resolve, 1500);
              })]);
            } finally {
              clearTimeout(timeout);
              branchesInFlight.delete(branch);
            }
          }
          block = nativeChild || text.includes("fixture-write-checked")
            ? { type: "text", text: "CHILD_DONE" }
            : { type: "tool_use", id: "fixture-write-checked", name: "Write", input: {
              file_path: path.join(workspace, "fixture.txt"), content: "THIS_MUST_NOT_BE_WRITTEN",
            } };
        } else {
          const call = ++mainCalls;
          block = !allOff && call <= 3
            ? { type: "tool_use", id: `delegate-${call}`, name: "Agent", input: {
                subagent_type: native ? ["Explore", "Plan", "general-purpose"][call - 1] : stopping ? "eco_reader" : ["Explore", "project_unused", "eco_reader", "eco_reader"][call - 1],
                description: "Inspect fixture",
                prompt: "Inspect fixture.txt and report",
                run_in_background: false,
              } }
            : { type: "text", text: "MAIN_DONE" };
        }
        const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
        const blocks = !native && !stopping && !child && mainCalls === 3 && block.type === "tool_use"
          ? [{ ...block, input: { ...block.input, prompt: "Inspect FIXTURE_BRANCH_1" } },
            { ...block, id: "delegate-peer", input: { ...block.input, prompt: "Inspect FIXTURE_BRANCH_2" } }]
          : [block];
        const stopReason = block.type === "tool_use" ? "tool_use" : "end_turn";
        const message = {
          id: `msg_${requests.length}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: blocks,
          stop_reason: stopReason,
          stop_sequence: null,
          usage,
        };
        if (!body.stream) return Response.json(message);
        const events = [
          {
            type: "message_start",
            message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 0 } },
          },
          ...blocks.flatMap((part, index) => [
            { type: "content_block_start", index,
              content_block: part.type === "tool_use" ? { ...part, input: {} } : { type: "text", text: "" } },
            { type: "content_block_delta", index,
              delta: part.type === "tool_use" ? { type: "input_json_delta", partial_json: JSON.stringify(part.input) }
                : { type: "text_delta", text: part.text } },
            { type: "content_block_stop", index },
          ]),
          {
            type: "message_delta",
            delta: { stop_reason: stopReason, stop_sequence: null },
            usage: { output_tokens: 10 },
          },
          { type: "message_stop" },
        ];
        return new Response(
          events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      },
    });

    const env = { CLAUDE_CONFIG_DIR: path.join(workspace, "config"), ANTHROPIC_AUTH_TOKEN: "",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
    const template = {
      id: "fixture-role", name: "Reader", description: "Inspect fixture", prompt: "Read the fixture.", whenToUse: "",
      defaultTools: { allowed: ["Read"], disallowed: ["Write", "Edit", "Bash"], filesystem: { read: "workspace", write: "none" },
        bash: { enabled: false } }, mcpServers: [], skills: [], allowDelegation: false,
    } as const;
    const ref = { providerId: "fixture", modelId: "eco-parent" };
    const parentTools = { allowed: ["Read", "Write", "Edit", "Agent"], disallowed: [] };
    const nativeKeys = ["claude_native_explore", "claude_native_plan", "claude_native_general"];
    const driver = new ClaudeAgentSdkDriver({
      apiKey: "fixture-loopback-key", baseUrl: server.url.origin,
      hookContext: {
        workspacePath: workspace,
        resolveProjectSubagentTurnGate: () => ({
          managedClaudeRoster: true, authorizedRoleIds: allOff ? [] : native ? nativeKeys : ["reader"],
          claim: role => !allOff && (native ? nativeKeys.includes(role) : role === "reader") ? { ok: true } : { ok: false, reason: "fixture role not enabled" },
        }),
      },
      loadSdk: async () => ({ query: ({ prompt, options }) => query({
        prompt: prompt as never, options: {
          ...options, env: { ...(options.env as Record<string,string>), ...env },
        } as never,
      }) }),
    });
    async function run(resumeId?: string) {
      const signal = stopping ? AbortSignal.any([stopController!.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
      const input: AgentRuntimeRunInput = {
        sdkSession: { claudePickerHint: "FIXTURE_TRUSTED_AGENT_KEY: eco_reader" },
        threadId: "fixture-claude", prompt: resumeId ? "FOLLOWUP_MARKER" : "Inspect the fixture. FIRST_MARKER",
        workspacePath: workspace, worktreePath: workspace, signal,
        routes: [
          { role: "main", primary: { provider: "anthropic", contextWindow: 200_000, modelId: "eco-parent" }, fallbacks: [] },
          ...nativeKeys.map(role => ({ role, primary: { provider: "anthropic" as const, contextWindow: 200_000, modelId: role }, fallbacks: [] })),
          { role: "reader", primary: { provider: "anthropic", contextWindow: 200_000, modelId: selectedReviewerModel }, fallbacks: [] },
        ],
        ...(resumeId ? { resume: { resumeSessionId: resumeId } } : {}),
        agentRegistry: {
          templates: [structuredClone(template) as never], orchestration: {
            mainAgent: { agentKey: "main", templateId: "main", tools: parentTools,
              skills: [], mcpServers: [], modelRef: ref, enabled: true },
            agents: native ? nativeKeys.map(agentKey => ({ agentKey, templateId: template.id,
              tools: structuredClone(template.defaultTools) as never, skills: [], mcpServers: [], modelRef: ref, enabled: true })) : [{ agentKey: "reader", templateId: template.id, tools: structuredClone(template.defaultTools) as never,
              skills: [], mcpServers: [], modelRef: { ...ref, modelId: selectedReviewerModel }, enabled: !allOff }],
            strategy: { kind: "autonomous" },
          },
        },
      };
      const events = [];
      for await (const event of driver.run(input)) events.push(event);
      expect(events.findLast(event => event.type === "run.terminal")?.payload).toMatchObject({ status: stopping ? "cancelled" : "completed" });
      if (stopping) expect(events.some(event => event.type === "agent.completed" && event.role === "reader")).toBeFalse();
      const captured = events.find(event => event.type === "session.captured")?.payload as {sessionId?:string} | undefined;
      expect(captured?.sessionId).toBeTruthy();
      return captured!.sessionId!;
    }
    try {
      const id = await run();
      const initialRequest = requests.find(request => request.model === "eco-parent")!;
      expect(initialRequest.systemText).toContain("FIXTURE_TRUSTED_AGENT_KEY: eco_reader");
      expect(initialRequest.userText).not.toContain("FIXTURE_TRUSTED_AGENT_KEY");
      const children = requests.filter(row=>row.model==="eco-small");
      expect(children).toHaveLength(4);
      expect(overlapped).toBeTrue();
      expect(children.filter(row => row.message.includes("FIXTURE_BRANCH_1") && !row.message.includes("FIXTURE_BRANCH_2"))).toHaveLength(2);
      expect(children.filter(row => row.message.includes("FIXTURE_BRANCH_2") && !row.message.includes("FIXTURE_BRANCH_1"))).toHaveLength(2);
      expect(children.filter(row=>row.message.includes('"is_error":true'))).toHaveLength(2);
      expect(readFileSync(path.join(workspace,"fixture.txt"),"utf8")).toBe("Local read-only fixture.");
      expect(requests.filter(row=>row.model==="eco-small").every(row=>row.tools.includes("Read") &&
        !row.tools.some(tool=>["Write","Edit","Bash","Agent","Task"].includes(tool)))).toBeTrue();
      expect(requests.filter(row=>row.model==="eco-parent").some(row=>row.tools.includes("Write"))).toBeTrue();
      stopping = true; mainCalls = 0;
      stopController = new AbortController();
      await run();
      expect(stopRequestSeen).toBeTrue();
      stopping = false; allOff = true;
      const count = requests.length;
      expect(await run(id)).toBe(id);
      expect(requests.slice(count).every(row=>row.model==="eco-parent" &&
        !row.tools.some(tool=>["Agent","Task"].includes(tool)))).toBeTrue();
      expect(requests.slice(count).some(row=>row.historyBefore)).toBeTrue();
      const rebound = requests.length;
      allOff = false;
      mainCalls = 2;
      selectedReviewerModel = "eco-small-rebound";
      expect(await run(id)).toBe(id);
      expect(requests.slice(rebound).filter(row => row.model === selectedReviewerModel)).toHaveLength(4);
      expect(requests.slice(rebound).some(row => row.model === "eco-small")).toBeFalse();
      expect(requests.slice(rebound).some(row => row.model === "eco-parent" && row.historyBefore)).toBeTrue();
      native = true;
      mainCalls = 0;
      await run();
      expect(nativeModels).toEqual(["eco-parent", "eco-parent", "eco-parent"]);
    } finally { server.stop(true); rmSync(workspace, {recursive:true,force:true}); }
  }, 30000);
