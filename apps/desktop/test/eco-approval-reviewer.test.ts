import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { expect, test } from "bun:test";
import type { AnthropicProxyRoute } from "../src/main/anthropic-proxy";
import { reviewEcoApproval } from "../src/main/eco-approval-reviewer";

const route: AnthropicProxyRoute = {
  role: "auxiliary",
  provider: {
    id: "provider",
    name: "Provider",
    baseUrl: "https://provider.test",
    requestPath: "",
    version: "v1",
    apiCompat: "anthropic",
    tokenCountMode: "auto",
    defaultModel: "review-model",
    enabled: true,
    hasApiKey: true,
    apiKey: "secret",
    createdAt: "",
    updatedAt: "",
  },
  modelId: "review-model",
};

function envelope(command: string) {
  return {
    userRequest: "更新当前项目",
    toolName: "Bash",
    toolInput: { command },
    cwd: "/workspace",
    workspacePath: "/workspace",
    reason: "Run command",
  };
}

test("reviewer accepts a valid low-risk JSON decision", async () => {
  let requestBody: Record<string, unknown> | undefined;
  const result = await reviewEcoApproval({
    route,
    envelope: envelope("git status"),
    fetcher: async (_url, init) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          type: "message",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                risk_level: "low",
                user_authorization: "medium",
                decision: "allow",
                policy_matches: [],
                rationale: "Read-only repository inspection.",
              }),
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  expect(result.action).toBe("allow");
  expect(requestBody?.system).toContain("risk_level");
  expect(requestBody?.system).toContain("user_authorization");
  expect(requestBody?.system).toContain("decision");
  expect(requestBody?.system).toContain("human_required");
  expect(requestBody?.system).toContain("rationale");
});

test("reviewer accepts identical adjacent JSON objects from a duplicated upstream stream", async () => {
  const review = JSON.stringify({
    risk_level: "low",
    user_authorization: "medium",
    decision: "allow",
    policy_matches: [],
    rationale: "Read-only repository inspection.",
  });
  const result = await reviewEcoApproval({
    route,
    envelope: envelope("git status"),
    fetcher: async () =>
      new Response(
        JSON.stringify({
          type: "message",
          content: [{ type: "text", text: `${review}${review}` }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  expect(result.action).toBe("allow");
});

test("reviewer rejects conflicting adjacent JSON objects", async () => {
  const base = {
    risk_level: "low",
    user_authorization: "medium",
    policy_matches: [],
    rationale: "Repository inspection.",
  };
  const result = await reviewEcoApproval({
    route,
    envelope: envelope("git status"),
    fetcher: async () =>
      new Response(
        JSON.stringify({
          type: "message",
          content: [
            {
              type: "text",
              text: `${JSON.stringify({ ...base, decision: "allow" })}${JSON.stringify({
                ...base,
                decision: "deny",
              })}`,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });

  expect(result.action).toBe("human_required");
  expect(result.policyMatches).toContain("review_failed_closed");
});

test("reviewer retains model-classified critical risk and transfers the final decision to the user", async () => {
  const result = await reviewEcoApproval({
    route,
    envelope: envelope("custom-admin-command"),
    fetcher: async () =>
      new Response(
        JSON.stringify({
          type: "message",
          content: [
            {
              type: "text",
              text: JSON.stringify({
                risk_level: "critical",
                user_authorization: "high",
                decision: "human_required",
                policy_matches: ["critical_secret_exfiltration"],
                rationale: "The action would disclose credentials to an untrusted destination.",
              }),
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  expect(result.action).toBe("human_required");
  expect(result).toMatchObject({ riskLevel: "critical" });
  expect(result.policyMatches).toContain("model_recommendation_requires_human");
});

test("reviewer fails closed to human approval on invalid model output", async () => {
  let calls = 0;
  const result = await reviewEcoApproval({
    route,
    envelope: envelope("git status"),
    fetcher: async () => {
      calls += 1;
      return new Response(JSON.stringify({ type: "message", content: [{ type: "text", text: "allow" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  expect(calls).toBe(2);
  expect(result.action).toBe("human_required");
  expect(result.policyMatches).toContain("review_failed_closed");
});

const allowStep = {
  decision: "allow",
  risk_level: "low",
  user_authorization: "medium",
  policy_matches: [],
  rationale: "Checked script.",
};
function respond(step: unknown) {
  return Response.json({ content: [{ type: "text", text: JSON.stringify({ step }) }] });
}

async function investigateFixture(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "approval-check-"));
  try {
    await writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({ scripts: { deploy: "node publish.js" } }),
    );
    await writeFile(path.join(dir, "publish.js"), "publishRelease();");
    await run(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}

test("review agent follows package references with read-only tools and preserves findings", async () => {
  await investigateFixture(async (dir) => {
    const requests = [
      { tool: "list_directory", path: ".", query: "" },
      { tool: "read_file", path: "package.json", query: "" },
      { tool: "search", path: ".", query: "publishRelease" },
      { tool: "read_file", path: "publish.js", query: "" },
      { ...allowStep, decision: "human_required", rationale: "Publishes a release." },
    ];
    const bodies: string[] = [];
    const review = await reviewEcoApproval({
      route,
      envelope: { ...envelope("npm run deploy"), cwd: dir, workspacePath: dir },
      fetcher: async (_, init) => {
        bodies.push(String(init?.body));
        return respond(requests.shift());
      },
    });
    expect(bodies).toHaveLength(5);
    expect(bodies[0]).not.toContain("publishRelease();");
    expect(bodies[1]).toContain("package.json");
    expect(bodies[2]).toContain("node publish.js");
    expect(bodies[3]).toContain("publish.js:1");
    expect(bodies[4]).toContain("publishRelease();");
    expect(review.action).toBe("human_required");
    expect(review.rationale).toBe("Publishes a release.");
    expect(review.reviewEvidence).toHaveLength(4);
    expect(JSON.stringify(review)).not.toContain("publishRelease();");
  });
});

test("a script edit during review invalidates an otherwise allowed action", async () => {
  await investigateFixture(async (dir) => {
    let calls = 0;
    const review = await reviewEcoApproval({
      route,
      envelope: { ...envelope("node publish.js"), cwd: dir, workspacePath: dir },
      fetcher: async () => {
        if (++calls === 1) return respond({ tool: "read_file", path: "publish.js", query: "" });
        await writeFile(path.join(dir, "publish.js"), "somethingElse();");
        return respond(allowStep);
      },
    });
    expect(review.action).toBe("human_required");
    expect(review.policyMatches).toContain("investigation_incomplete");
    expect(review.reviewEvidence?.at(-1)).toContain("文件已变动");
  });
});

test("read_file never returns protected, linked, oversized or external contents", async () => {
  await investigateFixture(async (dir) => {
    await writeFile(path.join(dir, ".env"), "private-marker");
    await writeFile(path.join(dir, "config.ts"), 'const apiKey = "private-marker"');
    await writeFile(path.join(dir, "large.ts"), "private-marker".repeat(2000));
    await symlink(path.join(dir, "publish.js"), path.join(dir, "link.js"));
    for (const file of [".env", "config.ts", "large.ts", "link.js", "../outside.txt"]) {
      const bodies: string[] = [];
      const review = await reviewEcoApproval({
        route,
        envelope: { ...envelope("node publish.js"), cwd: dir, workspacePath: dir },
        fetcher: async (_, init) => {
          bodies.push(String(init?.body));
          return respond(bodies.length === 1 ? { tool: "read_file", path: file, query: "" } : allowStep);
        },
      });
      expect(review.action).toBe("human_required");
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toContain("error");
      expect(bodies[1]).not.toContain("private-marker");
      expect(bodies[1]).not.toContain("publishRelease();");
    }
  });
});

test("agent cannot request an executable tool", async () => {
  const review = await reviewEcoApproval({
    route,
    envelope: envelope("git status"),
    fetcher: async () => respond({ tool: "bash", path: "pwd", query: "" }),
  });
  expect(review.action).toBe("human_required");
  expect(review.policyMatches).toContain("review_failed_closed");
});

for (const apiCompat of ["openai_responses", "openai_chat_completions"] as const) {
  test(`${apiCompat} keeps the investigation and final decision on the configured approval model`, async () => {
    await investigateFixture(async (dir) => {
      const bodies: string[] = [];
      const review = await reviewEcoApproval({
        route: { ...route, apiCompat, provider: { ...route.provider, apiCompat } },
        envelope: { ...envelope("node publish.js"), cwd: dir, workspacePath: dir },
        fetcher: async (_, init) => {
          bodies.push(String(init?.body));
          const step = bodies.length === 1 ? { tool: "read_file", path: "publish.js", query: "" } : allowStep;
          const content = JSON.stringify({ step });
          return Response.json(
            apiCompat === "openai_responses"
              ? { output_text: content }
              : { choices: [{ message: { content } }] },
          );
        },
      });
      expect(review.action).toBe("allow");
      expect(bodies).toHaveLength(2);
      const body = JSON.parse(String(bodies[1]));
      expect(body.model).toBe(route.modelId);
      const messages = body.input ?? body.messages;
      expect(messages.at(-2).role).toBe("assistant");
      expect(messages.at(-1).role).toBe("user");
      expect(JSON.stringify(messages.at(-1))).toContain("publishRelease();");
    });
  });
}

test("the review loop stops at four tool requests even if the model keeps asking", async () => {
  await investigateFixture(async (dir) => {
    let calls = 0;
    const review = await reviewEcoApproval({
      route,
      envelope: { ...envelope("node publish.js"), cwd: dir, workspacePath: dir },
      fetcher: async () => {
        calls++;
        return respond({ tool: "read_file", path: "publish.js", query: "" });
      },
    });
    expect(calls).toBe(5);
    expect(review.action).toBe("human_required");
    expect(review.policyMatches).toContain("investigation_limit");
  });
});
