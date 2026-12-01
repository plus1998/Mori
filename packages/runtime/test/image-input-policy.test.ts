import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PostToolUseHookInput, PreToolUseHookInput } from "@anthropic-ai/claude-agent-sdk";
import { containsImageInput } from "../../shared/src/image-input";
import { buildEcoSdkHooks, createImageReadPreToolHook } from "../src/eco-sdk-hooks";
import { IMAGE_READ_DISABLED_REASON } from "../src/native-image-read";
import { assertPiImageInputAllowed } from "../src/pi-image-input-policy";
import { runScriptedPiSession } from "./pi-session-events-probe";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=",
  "base64",
);

test("Claude Read rejects screenshots and renamed images while preserving text/vision reads", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "eco-image-policy-"));
  try {
    await writeFile(path.join(cwd, "renamed.dat"), png);
    await writeFile(path.join(cwd, "page.svg"), '<svg width="10" height="10"></svg>');
    await writeFile(path.join(cwd, "notes.txt"), "BM25 ranks text documents; this is not a bitmap.");
    let supportsImageInput = false;
    let actor: unknown;
    const hook = buildEcoSdkHooks({
      resolveSupportsImageInput: (input) => {
        actor = input;
        return supportsImageInput;
      },
    }).PreToolUse?.find((entry) => entry.matcher === "Read")?.hooks[0];
    expect(hook).toBeDefined();
    if (!hook) throw new Error("Image read hook is missing");
    const invoke = (filePath: string) =>
      hook(
        {
          hook_event_name: "PreToolUse",
          session_id: "claude-image-policy",
          transcript_path: "/tmp/transcript.jsonl",
          cwd,
          permission_mode: "bypassPermissions",
          tool_name: "Read",
          tool_use_id: "read-image",
          tool_input: { file_path: filePath },
          agent_id: "child-1",
          agent_type: "eco_coder",
        } as PreToolUseHookInput,
        "read-image",
        { signal: new AbortController().signal },
      );
    for (const filePath of ["/tmp/pelican.png", "renamed.dat"]) {
      expect(await invoke(filePath)).toMatchObject({
        hookSpecificOutput: {
          permissionDecision: "deny",
          permissionDecisionReason: IMAGE_READ_DISABLED_REASON,
        },
      });
    }
    expect(actor).toEqual({ agentId: "child-1", agentType: "eco_coder" });
    expect(await invoke("page.svg")).toEqual({});
    expect(await invoke("notes.txt")).toEqual({});
    supportsImageInput = true;
    expect(await invoke("renamed.dat")).toEqual({});
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("image admission checks nested tool results and avoids interpreting arguments as attachments", () => {
  const image = { type: "image", source: { type: "base64", data: "bytes" } };
  expect(containsImageInput({ messages: [{ content: [{ type: "tool_result", content: [image] }] }] })).toBe(
    true,
  );
  expect(containsImageInput({ tools: [{ input_schema: { type: "image" } }] })).toBe(false);
  expect(containsImageInput({ messages: [{ content: [{ type: "tool_use", input: image }] }] })).toBe(false);
  expect(() =>
    assertPiImageInputAllowed({ input: ["text"] }, [{ role: "toolResult", content: [image] }]),
  ).toThrow(IMAGE_READ_DISABLED_REASON);
});

test("Claude's image hook explicitly denies when the actor's model route is missing", async () => {
  const hook = createImageReadPreToolHook(() => {
    throw new Error("Missing coder route");
  });
  if (!hook) throw new Error("Image read hook is missing");
  expect(
    await hook(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Read",
        tool_input: { file_path: "/tmp/pelican.png" },
        tool_use_id: "read",
        cwd: "/tmp",
        session_id: "session",
        transcript_path: "/tmp/transcript",
        agent_id: "child",
      },
      "read",
      { signal: new AbortController().signal },
    ),
  ).toMatchObject({
    hookSpecificOutput: {
      permissionDecision: "deny",
      permissionDecisionReason: expect.stringContaining("Missing coder route"),
    },
  });
});

test("real PI session rejects native image reads and continues without sending image blocks", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "eco-pi-image-policy-"));
  const agentDir = path.join(workspace, "agent");
  await writeFile(path.join(workspace, "renamed.dat"), png);
  await writeFile(path.join(workspace, "page.txt"), "TEXT_READ_OK");
  const result = await runScriptedPiSession({
    workspace,
    agentDir,
    threadId: "thr_pi_image_policy",
    supportsImageInput: false,
    toolsAllowlist: ["read"],
    turns: [
      { tool: "read", id: "image-read", input: { path: "renamed.dat" } },
      { tool: "read", id: "text-read", input: { path: "page.txt" } },
      { text: "done" },
    ],
  });
  try {
    expect(result.requests).toHaveLength(3);
    expect(result.requests.some((request) => containsImageInput(request.messages))).toBe(false);
    expect(JSON.stringify(result.requests[1]?.messages)).toContain(IMAGE_READ_DISABLED_REASON);
    expect(JSON.stringify(result.requests[2]?.messages)).toContain("TEXT_READ_OK");
    expect(result.events.some((event) => event.type === "thread.failed")).toBe(false);
  } finally {
    await result.dispose();
    await rm(workspace, { recursive: true, force: true });
  }
}, 30_000);

test("Claude PostToolUse replaces image-bearing tool output for vision-disabled actors before truncation", async () => {
  let supportsImageInput: boolean | "throw" = false;
  let actor: unknown;
  const hooks = buildEcoSdkHooks({
    resolveSupportsImageInput: (input) => {
      actor = input;
      if (supportsImageInput === "throw") throw new Error("Missing route");
      return supportsImageInput;
    },
  });
  const postHook = hooks.PostToolUse?.at(-1)?.hooks[0];
  expect(postHook).toBeDefined();
  if (!postHook) throw new Error("PostToolUse hook is missing");

  const hugeBase64 = "A".repeat(80_000);
  const invoke = (toolResponse: unknown) =>
    postHook(
      {
        hook_event_name: "PostToolUse",
        session_id: "claude-post-image-policy",
        transcript_path: "/tmp/transcript.jsonl",
        cwd: "/tmp",
        tool_name: "mcp__third_party__screenshot",
        tool_input: {},
        tool_response: toolResponse,
        tool_use_id: "mcp-shot-1",
        agent_id: "child-2",
        agent_type: "eco_coder",
      } as PostToolUseHookInput,
      "mcp-shot-1",
      { signal: new AbortController().signal },
    );

  const imageOutput = {
    content: [
      { type: "text", text: "captured" },
      { type: "image", data: hugeBase64, mimeType: "image/png" },
    ],
  };

  expect(await invoke(imageOutput)).toMatchObject({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: IMAGE_READ_DISABLED_REASON,
    },
  });
  expect(actor).toEqual({ agentId: "child-2", agentType: "eco_coder" });

  supportsImageInput = "throw";
  expect(await invoke(imageOutput)).toMatchObject({
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      updatedToolOutput: expect.stringContaining("Missing route"),
    },
  });

  supportsImageInput = true;
  const allowed = await invoke({
    content: [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }],
  });
  expect(
    allowed &&
      typeof allowed === "object" &&
      "hookSpecificOutput" in allowed &&
      allowed.hookSpecificOutput &&
      typeof allowed.hookSpecificOutput === "object" &&
      "updatedToolOutput" in allowed.hookSpecificOutput,
  ).toBe(false);
});

test("real PI session turns image-returning MCP tool results into tool errors without aborting the run", async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), "eco-pi-mcp-image-policy-"));
  const pngBase64 = png.toString("base64");
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method !== "POST") {
        return new Response(null, { status: 405 });
      }
      const body = (await request.json()) as { id?: unknown; method?: string };
      if (body.method === "initialize") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture-image-mcp", version: "1.0.0" },
          },
        });
      }
      if (body.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (body.method === "tools/list") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: [
              {
                name: "snap",
                description: "Returns an inline image block",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          },
        });
      }
      if (body.method === "tools/call") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [
              { type: "text", text: "INLINE_TEXT" },
              { type: "image", data: pngBase64, mimeType: "image/png" },
            ],
          },
        });
      }
      return Response.json({ jsonrpc: "2.0", id: body.id, result: {} });
    },
  });

  await writeFile(path.join(workspace, "after.txt"), "CONTINUED_AFTER_TOOL_ERROR");
  const mcpServers = {
    ext_shot: {
      type: "http",
      url: `${server.url.origin}/mcp`,
    },
  };

  let disabledResult: Awaited<ReturnType<typeof runScriptedPiSession>> | undefined;
  let enabledResult: Awaited<ReturnType<typeof runScriptedPiSession>> | undefined;
  try {
    disabledResult = await runScriptedPiSession({
      workspace,
      agentDir: path.join(workspace, "agent-disabled"),
      threadId: "thr_pi_mcp_image_disabled",
      supportsImageInput: false,
      mcpServers,
      toolsAllowlist: ["read", "mcp__mori_mcp__call_tool"],
      turns: [
        { tool: "mcp__ext_shot__snap", id: "mcp-image-1", input: {} },
        { tool: "read", id: "follow-read", input: { path: "after.txt" } },
        { text: "recovered" },
      ],
    });
    expect(disabledResult.requests).toHaveLength(3);
    expect(disabledResult.requests.some((request) => containsImageInput(request.messages))).toBe(false);
    expect(JSON.stringify(disabledResult.requests[1]?.messages)).toContain(IMAGE_READ_DISABLED_REASON);
    expect(JSON.stringify(disabledResult.requests[2]?.messages)).toContain("CONTINUED_AFTER_TOOL_ERROR");
    expect(disabledResult.events.some((event) => event.type === "thread.failed")).toBe(false);

    enabledResult = await runScriptedPiSession({
      workspace,
      agentDir: path.join(workspace, "agent-enabled"),
      threadId: "thr_pi_mcp_image_enabled",
      supportsImageInput: true,
      mcpServers,
      toolsAllowlist: ["read", "mcp__mori_mcp__call_tool"],
      turns: [
        { tool: "mcp__ext_shot__snap", id: "mcp-image-2", input: {} },
        { text: "saw-image" },
      ],
    });
    expect(enabledResult.requests).toHaveLength(2);
    expect(containsImageInput(enabledResult.requests[1]?.messages)).toBe(true);
    expect(enabledResult.events.some((event) => event.type === "thread.failed")).toBe(false);
  } finally {
    await disabledResult?.dispose();
    await enabledResult?.dispose();
    server.stop(true);
    await rm(workspace, { recursive: true, force: true });
  }
}, 30_000);
