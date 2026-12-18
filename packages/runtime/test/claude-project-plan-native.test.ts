import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeAgentSdkDriver } from "../src/claude-agent-sdk";
import type { AgentRuntimeRunInput, EcoPlanningContext } from "../src";

test.skipIf(process.env.ECO_CLAUDE_PLAN_NATIVE_TEST !== "1")(
  "Claude Plan: deferred approval resumes the same native session with the confirmed roster",
  async () => {
    const workspace = mkdtempSync(path.join(os.tmpdir(), "eco-claude-project-plan-"));
    writeFileSync(path.join(workspace, "fixture.txt"), "Local read-only fixture.");
    mkdirSync(path.join(workspace,".claude/agents"),{recursive:true});
    writeFileSync(path.join(workspace,".claude/agents/project_unused.md"),"---\nname: project_unused\ndescription: Project fixture\n---\nRead fixture.");
    let executing = false;
    let planSent = false;
    let delegateSent = false;
    const requests: Array<{ model: string; tools: string[]; message: string }> = [];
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
        requests.push({ model: body.model, tools: (body.tools ?? []).map(tool => tool.name), message: text });
        let block:
          | { type: "text"; text: string }
          | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };
        if (body.model === "eco-specialist") {
          block = { type: "text", text: "SPECIALIST_DONE" };
        } else if (!executing && !text.includes("toolu_fixture_plan_write")) {
          const planPath = /your plan at (.*?\.md) using the Write tool/i.exec(text)?.[1];
          if (!planPath) return Response.json({error:"missing fixture plan path"},{status:422});
          block = {type:"tool_use",id:"toolu_fixture_plan_write",name:"Write",input:{
            file_path:planPath,content:"# Fixture plan\nInspect fixture.txt with the selected specialist."}};
        } else if (!executing && !planSent) {
          planSent = true;
          block = { type: "tool_use", id: "toolu_fixture_exit", name: "ExitPlanMode",
            input: { allowedPrompts: [] } };
        } else if (executing && !delegateSent) {
          delegateSent = true;
          block = { type: "tool_use", id: "toolu_fixture_agent", name: "Agent",
            input: { subagent_type: "eco_reader", description: "Inspect fixture",
              prompt: "Inspect FIXTURE_PLAN_BRANCH", run_in_background: false } };
        } else {
          block = { type: "text", text: executing ? "EXECUTION_DONE" : "PLAN_FALLBACK" };
        }
        const blocks = [block];
        const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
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
    const sdkQueries: Array<{ permissionMode: unknown; resume: unknown }> = [];
    const makeDriver = () => new ClaudeAgentSdkDriver({
      managedClaudeSession: true,
      toolPermissionHandler: async () => ({ behavior: "allow" }),
      apiKey: "fixture-loopback-key", baseUrl: server.url.origin,
      hookContext: {
        workspacePath: workspace,
        resolveProjectSubagentTurnGate: () => ({
          managedClaudeRoster: true, authorizedRoleIds: executing ? ["reader"] : [],
          claim: role => executing && role === "reader" ? { ok: true } : { ok: false, reason: "fixture role not enabled" },
        }),
      },
      loadSdk: async () => ({
        query: ({ prompt, options }) => {
          sdkQueries.push({ permissionMode: options.permissionMode, resume: options.resume });
          return query({
            prompt: prompt as never,
            options: { ...options, env: { ...(options.env as Record<string, string>), ...env } } as never,
          });
        },
      }),
    });
    function buildInput(resumeId?: string): AgentRuntimeRunInput {
      const signal = AbortSignal.timeout(10_000);
      return {
        threadId: "fixture-claude", prompt: resumeId ? "APPROVAL_MARKER" : "Plan to inspect the fixture. FIRST_MARKER",
        workspacePath: workspace, worktreePath: workspace, signal,
        routes: [
          { role: "main", primary: { provider: "anthropic", contextWindow: 200_000, modelId: "eco-parent" }, fallbacks: [] },
          { role: "reader", primary: { provider: "anthropic", contextWindow: 200_000, modelId: "eco-specialist" }, fallbacks: [] },
        ],
        ...(resumeId ? { resume: { resumeSessionId: resumeId } } : {}),
        agentRegistry: {
          templates: [structuredClone(template) as never], orchestration: {
            mainAgent: { agentKey: "main", templateId: "main", tools: parentTools,
              skills: [], mcpServers: [], modelRef: ref, enabled: true },
            agents: [{ agentKey: "reader", templateId: template.id, tools: structuredClone(template.defaultTools) as never,
              skills: [], mcpServers: [], modelRef: { ...ref, modelId: "eco-specialist" }, enabled: executing }],
            strategy: { kind: "autonomous" },
          },
        },
      };
    }
    try {
      for (const reopenDriver of [false, true]) {
        executing = planSent = delegateSent = false;
        const first = requests.length;
        const firstQuery = sdkQueries.length;
        const driver = makeDriver();
        const planningEvents = await Array.fromAsync(driver.runPlan(buildInput()));
        const ready = planningEvents.find(event => event.type === "plan.ready")?.payload as EcoPlanningContext | undefined;

        expect(sdkQueries.slice(firstQuery)).toEqual([{ permissionMode: "plan", resume: undefined }]);
        expect(ready?.plan).toContain("Inspect fixture.txt with the selected specialist.");
        expect(ready?.deferredExitPlanToolUseId).toBe("toolu_fixture_exit");
        const sessionId = (planningEvents.find(event => event.type === "session.captured")?.payload as {sessionId?:string})?.sessionId;
        expect(sessionId).toBeTruthy();
        expect(requests.slice(first).every(row => row.model === "eco-parent" &&
          row.tools.includes("ExitPlanMode") && !row.tools.some(tool => ["Agent","Task"].includes(tool)))).toBeTrue();
        const boundary = requests.length;
        executing = true;
        const runner = reopenDriver ? makeDriver() : driver;
        const events = await Array.fromAsync(runner.runContinuation(buildInput(sessionId), "execution",
          JSON.parse(JSON.stringify(ready))));
        expect(events.findLast(event => event.type === "run.terminal")?.payload).toMatchObject({ status: "completed" });
        expect(events.find(event => event.type === "session.captured")?.payload).toMatchObject({ sessionId });
        expect(sdkQueries.slice(firstQuery + 1)).toEqual([{ permissionMode: "default", resume: sessionId }]);
        const after = requests.slice(boundary);
        expect(after.some(row => row.model === "eco-parent" && row.message.includes("FIRST_MARKER") &&
          row.message.includes("APPROVAL_MARKER") && row.tools.some(tool => ["Agent","Task"].includes(tool)))).toBeTrue();
        const children = after.filter(row => row.model === "eco-specialist");
        expect(children).toHaveLength(1);
        expect(children[0]?.message).toContain("FIXTURE_PLAN_BRANCH");
      }
    } finally { server.stop(true); rmSync(workspace, {recursive:true,force:true}); }
  }, 30000);
