import { expect, test } from "bun:test";
import type { EcoGatewayServer } from "@eco/gateway";
import { createEcoSdkBridgeHandler, type EcoSdkBridgeOptions } from "../src/main/eco-sdk-bridge";
import { fingerprintGitCommitRoute, GIT_COMMIT_ROUTE_LOCK_HEADER } from "../src/main/git-commit-route-lock";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asGitCommitMessageReply, GitCommitGenerationRegistry, GitCommitMessageError, isGitCommitRequestId } from "../src/main/git-commit-generation";
import { handleGitCommit, handleGitGenerateCommitMessage } from "../src/main/git-service";
import type { GitRunner } from "../src/main/git-operations";

const selection = { providerId: "fixture", modelId: "fixture-model", candidateModelId: "fixture-candidate" };

function deps(run: GitRunner, fetcher?: typeof fetch, signal?: AbortSignal, requestPath = () => ""): Parameters<typeof handleGitGenerateCommitMessage>[1] {
  return {
    providerStore: {
      listProvidersWithSecrets: () => [{
        id: selection.providerId, name: "Fixture only", enabled: true, apiCompat: "anthropic",
        baseUrl: "http://fixture.test", requestPath: "", version: "v1", apiKey: "fixture",
      }],
      listStatelessModelCandidates: () => [{
        id: selection.candidateModelId, modelId: selection.modelId, displayName: "Fixture only", apiCompat: "anthropic",
        baseUrl: "http://fixture.test", requestPath: requestPath(), version: "v1",
      }],
    },
    gitSettingsStore: { get: () => ({}) },
    run,
    ...(fetcher ? { fetcher } : {}),
    ...(signal ? { signal } : {}),
  } as unknown as Parameters<typeof handleGitGenerateCommitMessage>[1];
}

test("cancellation is isolated by sender and request, and old cleanup cannot cancel a retry", () => {
  const jobs = new GitCommitGenerationRegistry();
  const first = jobs.start(1, "one")!;
  const otherWindow = jobs.start(2, "one")!;
  expect(jobs.start(1, "one")).toBeUndefined();
  expect(jobs.cancel(3, "one")).toBe(false);
  expect(jobs.cancel(1, "missing")).toBe(false);
  expect(jobs.cancel(1, "one")).toBe(true);
  expect(first.signal.aborted).toBe(true);
  expect(otherWindow.signal.aborted).toBe(false);
  expect(jobs.cancel(1, "one")).toBe(false);
  first.finish();
  const retry = jobs.start(1, "one")!;
  first.finish();
  expect(first.cancel()).toBe(false);
  expect(jobs.cancel(1, "one")).toBe(true);
  expect(retry.signal.aborted).toBe(true);
  otherWindow.finish();
  retry.finish();
  expect(isGitCommitRequestId("id_with-a-dash")).toBe(true);
  expect(isGitCommitRequestId("/not/an/id")).toBe(false);
});

test("only the failure code and diagnostic HTTP status cross IPC", async () => {
  const privateFixture = "Error invoking remote method: https://test:secret@example.test/private/body";
  await expect(asGitCommitMessageReply(async () => { throw new Error(privateFixture); }))
    .resolves.toEqual({ ok: false, code: "request_failed" });
  await expect(asGitCommitMessageReply(async () => { throw new GitCommitMessageError("request_failed", privateFixture, 502); }))
    .resolves.toEqual({ ok: false, code: "request_failed", httpStatus: 502 });
  await expect(asGitCommitMessageReply(async () => { throw new GitCommitMessageError("context_limit", privateFixture, 400); }))
    .resolves.toEqual({ ok: false, code: "context_limit" });
});

test("unreadable unstaged changes do not masquerade as empty or reach the model", async () => {
  let fetches = 0;
  const fake = (async () => { fetches++; throw new Error("must not call"); }) as typeof fetch;
  const run: GitRunner = async (command) => {
    if (command.join(" ") === "git diff --name-status") return { exitCode: 128, stdout: "", stderr: "private fixture error" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  await expect(asGitCommitMessageReply(() => handleGitGenerateCommitMessage({
    workspacePath: "/fixture", includeUnstaged: true, modelSelection: selection,
  }, deps(run, fake)))).resolves.toEqual({ ok: false, code: "git_read_failed" });
  expect(fetches).toBe(0);
});

async function isolateGit(command: string[], cwd: string) {
  const child = Bun.spawn(command, {
    cwd,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    stdout: "pipe", stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

test("cancel during a slow Git read never starts the model or writes the index; implicit failure also writes nothing", async () => {
  const workspacePath = await mkdtemp(join(tmpdir(), "mori-cancel-git-fixture-"));
  try {
    const git = async (...args: string[]) => {
      const result = await isolateGit(["git", "-c", "core.hooksPath=/dev/null", ...args], workspacePath);
      if (result.exitCode) throw new Error(result.stderr);
      return result.stdout.trim();
    };
    await git("init", "-q");
    await git("config", "user.name", "Fixture");
    await git("config", "user.email", "fixture@example.test");
    await writeFile(join(workspacePath, "sample.txt"), "before\n");
    await git("add", "sample.txt");
    await git("commit", "-qm", "test: setup");
    const head = await git("rev-parse", "HEAD");
    await writeFile(join(workspacePath, "sample.txt"), "after\n");
    await writeFile(join(workspacePath, "untracked.txt"), "fake fixture, not user data");
    const before = await git("status", "--porcelain");
    expect(await git("diff", "--cached", "--name-only")).toBe("");

    const controller = new AbortController();
    let release!: () => void;
    let entered!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    let runCalls = 0;
    let fetches = 0;
    const slow: GitRunner = async (args, cwd) => {
      runCalls++;
      entered();
      await hold;
      return isolateGit(args, cwd);
    };
    const rejected = (async () => {
      fetches++;
      return Response.json({ error: { code: "context_length_exceeded", message: "fixture" } }, { status: 400 });
    }) as typeof fetch;
    const request = { workspacePath, includeUnstaged: true, modelSelection: selection };
    const work = asGitCommitMessageReply(() => handleGitGenerateCommitMessage(request, deps(slow, rejected, controller.signal)));
    await Promise.race([started, work.then(reply => { throw new Error(JSON.stringify(reply)); })]);
    controller.abort();
    release();
    await expect(work).resolves.toEqual({ ok: false, code: "cancelled" });
    expect(runCalls).toBe(1);
    expect(fetches).toBe(0);
    expect(await git("status", "--porcelain")).toBe(before);

    await expect(handleGitCommit(request, deps(isolateGit, rejected))).rejects.toMatchObject({ code: "context_limit" });
    expect(fetches).toBe(1);
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await git("diff", "--cached", "--name-only")).toBe("");
    expect(await git("status", "--porcelain")).toBe(before);

    const valid = (async () => Response.json({
      content: [{ type: "text", text: "test: summarize fixture" }],
    })) as typeof fetch;
    const generated = await handleGitGenerateCommitMessage(request, deps(isolateGit, valid));
    expect(generated.message).toBe("test: summarize fixture");
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await git("diff", "--cached", "--name-only")).toBe("");

    const localRun: GitRunner = ([command, ...args], cwd) => isolateGit([command!, "-c", "core.hooksPath=/dev/null", ...args], cwd);
    const manual = await handleGitCommit({ workspacePath, includeUnstaged: true, message: "test: manual draft" }, deps(localRun));
    expect(manual.generated).toBe(false);
    expect(await git("log", "-1", "--format=%s")).toBe("test: manual draft");
    expect(await git("status", "--porcelain")).toBe("");
  } finally {
    await rm(workspacePath, { recursive: true, force: true });
  }
});

test("an endpoint change during the Git read stops before sending a diff", async () => {
  let path = "";
  let fetches = 0;
  const fake = (async () => { fetches++; throw new Error("must not call"); }) as typeof fetch;
  const run: GitRunner = async (command) => {
    path = "/new-endpoint";
    return { exitCode: 0, stdout: command.includes("--name-status") ? "M\tfixture.txt\n" : "", stderr: "" };
  };
  await expect(asGitCommitMessageReply(() => handleGitGenerateCommitMessage({
    workspacePath: "/fixture", includeUnstaged: false, modelSelection: selection,
  }, deps(run, fake, undefined, () => path)))).resolves.toEqual({ ok: false, code: "model_not_ready" });
  expect(fetches).toBe(0);
});

test("the SDK Bridge checks a commit candidate's exact endpoint at the last routing boundary", async () => {
  const canonical = "cand-fixture";
  const base = {
    id: selection.providerId, baseUrl: "http://fixture.test", requestPath: "/original",
    apiCompat: "openai_chat_completions", version: "v1",
  };
  const route = { modelId: selection.modelId, provider: base };
  let current = base;
  let calls = 0;
  const handler = createEcoSdkBridgeHandler({
    gateway: {
      async handleRequest(request: Request) {
        calls++;
        expect(request.headers.has(GIT_COMMIT_ROUTE_LOCK_HEADER)).toBe(false);
        expect(await request.json()).toMatchObject({ model: selection.modelId });
        return Response.json({ ok: true });
      },
    } as EcoGatewayServer,
    async resolveCandidateModel() {
      return {
        candidate: { id: canonical, modelId: selection.modelId, apiCompat: "openai_chat_completions" },
        provider: current,
        gatewayProvider: { upstreamKind: "openai-chat" },
      } as unknown as Awaited<ReturnType<NonNullable<EcoSdkBridgeOptions["resolveCandidateModel"]>>>;
    },
    onLog: () => {},
  });
  const request = () => new Request("http://127.0.0.1/v1/chat/completions", {
    method: "POST",
    headers: { [GIT_COMMIT_ROUTE_LOCK_HEADER]: fingerprintGitCommitRoute(route), "content-type": "application/json" },
    body: JSON.stringify({ model: canonical, messages: [{ role: "user", content: "synthetic fixture only" }] }),
  });
  current = { ...base, requestPath: "/other-endpoint" };
  const stale = await handler(request());
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: { code: "bound_model_changed" } });
  expect(calls).toBe(0);

  current = base;
  expect((await handler(request())).status).toBe(200);
  expect(calls).toBe(1);
});
