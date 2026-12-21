import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleGitCommit, handleGitGenerateCommitMessage, handleGitListCommitModelOptions } from "../src/main/git-service";

const unusedDeps = {} as never;

for (const includePricing of [false, undefined]) {
  test(`model options ${includePricing === false ? "read local identities without pricing" : "retain pricing by default"}`, async () => {
    let pricingCalls = 0;
    const deps = {
      providerStore: {
        listProvidersWithSecrets: () => [{
          id: "local",
          name: "Local",
          enabled: true,
          baseUrl: "https://local.example",
          apiCompat: "openai_responses",
        }],
        listStatelessModelCandidates: () => [{ id: "local-model", modelId: "model", displayName: "Local model" }],
      },
      pricingCache: {
        lookupForRoute: async () => { pricingCalls += 1; return null; },
      },
    } as unknown as Parameters<typeof handleGitListCommitModelOptions>[1];
    const result = await handleGitListCommitModelOptions(
      includePricing === undefined ? {} : { includePricing }, deps,
    );
    expect(pricingCalls).toBe(includePricing === false ? 0 : 1);
    expect(result.options).toMatchObject([{
      candidateModelId: "local-model",
      providerId: "local",
      providerBaseUrl: "https://local.example",
      providerApiCompat: "openai_responses",
      modelId: "model",
      modelLabel: "Local model",
    }]);
  });
}

test("commit message generation rejects a missing Git commit model before touching Git", async () => {
  await expect(
    handleGitGenerateCommitMessage(
      {
        workspacePath: "/workspace",
        includeUnstaged: true,
      },
      unusedDeps,
    ),
  ).rejects.toThrow(/Git 提交模型/);
});

test("commit without a message rejects a missing Git commit model before touching Git", async () => {
  await expect(
    handleGitCommit(
      {
        workspacePath: "/workspace",
        mainAgentConfigId: "main",
        includeUnstaged: true,
      },
      unusedDeps,
    ),
  ).rejects.toThrow(/Git 提交模型/);
});

test("commit message generation accepts untracked-only workspaces when includeUnstaged is true", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "eco-git-service-untracked-"));
  let capturedUserPrompt = "";
  try {
    await writeFile(join(workspacePath, "notes.md"), "# New notes\n", "utf8");
    const run = async (args: string[], _cwd: string) => {
      if (args.join(" ") === "git ls-files --others --exclude-standard -z") {
        return { exitCode: 0, stdout: "notes.md\0", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const fetcher = (async (_input: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      capturedUserPrompt = parsed.messages?.[0]?.content ?? "";
      return new Response(
        JSON.stringify({
          type: "message",
          content: [{ type: "text", text: "docs: add initial notes" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const deps = {
      providerStore: {
        listProvidersWithSecrets: () => [
          {
            id: "local",
            name: "Local",
            enabled: true,
            apiCompat: "anthropic",
            baseUrl: "http://example.test",
            requestPath: "/v1/messages",
            version: "v1",
            apiKey: "test-key",
          },
        ],
        listStatelessModelCandidates: () => [
          {
            id: "local-model",
            modelId: "model",
            displayName: "Local model",
            baseUrl: "http://example.test",
            requestPath: "/v1/messages",
            version: "v1",
            apiCompat: "anthropic",
          },
        ],
      },
      gitSettingsStore: {
        get: () => ({}),
      },
      run,
      fetcher,
    } as unknown as Parameters<typeof handleGitGenerateCommitMessage>[1];

    const result = await handleGitGenerateCommitMessage(
      {
        workspacePath,
        includeUnstaged: true,
        modelSelection: {
          providerId: "local",
          modelId: "model",
          candidateModelId: "local-model",
        },
      },
      deps,
    );
    expect(result.message).toBe("docs: add initial notes");
    expect(capturedUserPrompt).toContain("## Untracked files");
    expect(capturedUserPrompt).toContain("notes.md");
    expect(capturedUserPrompt).toContain("+# New notes");

    await expect(
      handleGitGenerateCommitMessage(
        {
          workspacePath,
          includeUnstaged: false,
          modelSelection: {
            providerId: "local",
            modelId: "model",
            candidateModelId: "local-model",
          },
        },
        deps,
      ),
    ).rejects.toThrow("没有可提交的变更。");
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});
