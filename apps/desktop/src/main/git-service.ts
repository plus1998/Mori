import { buildCommitModelOptions } from "../shared/commit-model-options";
import type {
  AuxiliaryModelSelection,
  CommitModelOptionView,
  GitCommitRequest,
  GitCommitResult,
  GitGenerateCommitMessageRequest,
  GitGenerateCommitMessageResult,
  GitListCommitModelOptionsRequest,
  GitListCommitModelOptionsResult,
  GitPullRequest,
  GitPullResult,
  GitPushRequest,
  GitPushResult,
  GitSaveCommitModelPreferenceRequest,
  GitSaveCommitModelPreferenceResult,
  RuntimeAgentRole,
} from "../shared/ipc";
import {
  type CommitMessageModelPreference,
  listCommitMessageCandidateModels,
} from "../shared/resolve-commit-message-route";
import type { AgentOrchestrationStore } from "./agent-orchestration-store";
import type { AnthropicProxyRoute } from "./anthropic-proxy";
import { resolveAuxiliaryModelRoute } from "./auxiliary-model-route";
import { lookupCommitModelPricingHints } from "./billing-resolver";
import { summarizeCommitMessage } from "./git-commit-message";
import { GitCommitMessageError } from "./git-commit-generation";
import { fingerprintGitCommitRoute } from "./git-commit-route-lock";
import {
  checkoutGitBranch,
  collectCommitDiffContext,
  createCommit,
  createGitBranch,
  defaultGitRunner,
  discardWorkspaceChanges,
  fetchFromOrigin,
  type GitRunner,
  getGitCommitDetail,
  getGitWorkingTreeStatus,
  getWorkspaceDiff,
  getWorkspaceFileDiff,
  listGitCommits,
  pullChanges,
  pushChanges,
  stageChanges,
} from "./git-operations";
import type { GitSettingsStore } from "./git-settings-store";
import type { ModelsDevPricingCache } from "./models-dev-pricing-cache";
import type { ProviderStore } from "./provider-store";
import { logUpstreamError } from "./upstream-log";
import type { WorkflowSettingsStore } from "./workflow-settings-store";

const COMMIT_MESSAGE_ROLE: RuntimeAgentRole = "explore";

async function listCommitCandidates(input: { providerStore: ProviderStore }) {
  const providers = input.providerStore.listProvidersWithSecrets();
  return listCommitMessageCandidateModels(providers, (providerId) =>
    input.providerStore.listStatelessModelCandidates(providerId),
  );
}

export async function resolveCommitProxyRoute(input: {
  modelSelection?: AuxiliaryModelSelection;
  candidateModelIdPreference?: CommitMessageModelPreference;
  providerStore: ProviderStore;
}): Promise<{ route: AnthropicProxyRoute; candidateModelId: string }> {
  let selection = input.modelSelection;
  if (!selection) {
    requireCommitCandidateModelId(input.candidateModelIdPreference);
    const candidates = await listCommitCandidates({ providerStore: input.providerStore });
    const selected = candidates.find((entry) => entry.candidateModelId === input.candidateModelIdPreference);
    if (!selected) throw new Error(`Git 提交模型已不在候选模型列表中：${input.candidateModelIdPreference}`);
    selection = {
      providerId: selected.providerId,
      modelId: selected.modelId,
      candidateModelId: selected.candidateModelId,
    };
  }
  return {
    route: resolveAuxiliaryModelRoute(selection, input.providerStore),
    candidateModelId: selection.candidateModelId,
  };
}

export async function handleGitListCommitModelOptions(
  request: GitListCommitModelOptionsRequest,
  deps: {
    providerStore: ProviderStore;
    agentOrchestrationStore: AgentOrchestrationStore;
    gitSettingsStore: GitSettingsStore;
    pricingCache: ModelsDevPricingCache;
  },
): Promise<GitListCommitModelOptionsResult> {
  const providers = deps.providerStore.listProvidersWithSecrets();
  const candidates = listCommitMessageCandidateModels(
    providers,
    (providerId) => deps.providerStore.listStatelessModelCandidates(providerId),
  );
  const hints =
    request.includePricing === false
      ? []
      : await lookupCommitModelPricingHints(
          deps.pricingCache,
          providers,
          candidates.map((candidate) => ({
            candidateModelId: candidate.candidateModelId,
            providerId: candidate.providerId,
            providerName: candidate.providerName,
            modelId: candidate.modelId,
            ...(candidate.modelsDevMapping ? { modelsDevMapping: candidate.modelsDevMapping } : {}),
            ...(candidate.manualSpec ? { manualSpec: candidate.manualSpec } : {}),
          })),
        );
  const options: CommitModelOptionView[] = buildCommitModelOptions(candidates, hints);
  return {
    options,
    savedCandidateModelId: "auto",
  };
}

export async function handleGitSaveCommitModelPreference(
  request: GitSaveCommitModelPreferenceRequest,
  deps: {
    providerStore: ProviderStore;
    gitSettingsStore: GitSettingsStore;
    workflowSettingsStore: WorkflowSettingsStore;
  },
): Promise<GitSaveCommitModelPreferenceResult> {
  const candidates = await listCommitCandidates({ providerStore: deps.providerStore });
  const selected = candidates.find((candidate) => candidate.candidateModelId === request.candidateModelId);
  if (!selected) {
    throw new Error(`Git 提交模型已不在候选模型列表中：${request.candidateModelId}`);
  }
  const selection: AuxiliaryModelSelection = {
    providerId: selected.providerId,
    modelId: selected.modelId,
    candidateModelId: selected.candidateModelId,
    ...(request.accountId ? { accountId: request.accountId } : {}),
  };
  // Validate before overwriting the preference; OAuth requires an explicit account.
  resolveAuxiliaryModelRoute(selection, deps.providerStore);
  const workflow = deps.workflowSettingsStore.get();
  deps.workflowSettingsStore.save({
    ...workflow,
    defaultAuxiliaryModel: selection,
  });
  return { savedCandidateModelId: request.candidateModelId };
}

export async function handleGitGenerateCommitMessage(
  request: GitGenerateCommitMessageRequest,
  deps: {
    providerStore: ProviderStore;
    agentOrchestrationStore: AgentOrchestrationStore;
    gitSettingsStore: GitSettingsStore;
    pricingCache: ModelsDevPricingCache;
    run?: GitRunner;
    onCommitMessageDelta?: (text: string) => void;
    signal?: AbortSignal;
    fetcher?: typeof fetch;
  },
): Promise<GitGenerateCommitMessageResult> {
  const checkCancellation = () => {
    if (deps.signal?.aborted) throw new GitCommitMessageError("cancelled");
  };
  checkCancellation();
  const resolveModel = async () => {
    try {
      return await resolveCommitProxyRoute({
        ...(request.modelSelection ? { modelSelection: request.modelSelection } : {}),
        ...(request.candidateModelId ? { candidateModelIdPreference: request.candidateModelId } : {}),
        providerStore: deps.providerStore,
      });
    } catch {
      checkCancellation();
      throw new GitCommitMessageError("model_not_ready", "未指定或无法使用 Git 提交模型。");
    }
  };
  const { route, candidateModelId } = await resolveModel();
  const git = deps.run ?? defaultGitRunner;
  const run: GitRunner = async (args, cwd) => {
    checkCancellation();
    const result = await git(args, cwd);
    checkCancellation();
    return result;
  };
  // Read without changing the index. Slow Git/file work must not trigger a model call after cancellation.
  let context: Awaited<ReturnType<typeof collectCommitDiffContext>>;
  try {
    context = await collectCommitDiffContext(request.workspacePath, request.includeUnstaged, run);
  } catch {
    checkCancellation();
    throw new GitCommitMessageError("git_read_failed");
  }
  checkCancellation();
  if (!context.stagedNameStatus.trim() && !context.unstagedNameStatus?.trim() && !context.untrackedFiles?.length) {
    throw new GitCommitMessageError("no_changes", "没有可提交的变更。");
  }
  const current = await resolveModel();
  checkCancellation();
  if (candidateModelId !== current.candidateModelId || fingerprintGitCommitRoute(route) !== fingerprintGitCommitRoute(current.route)) {
    throw new GitCommitMessageError("model_not_ready");
  }
  const commitInstructions = deps.gitSettingsStore.get().commitMessageInstructions;
  let message: string;
  try {
    message = await summarizeCommitMessage(route, context, deps.fetcher, commitInstructions, deps.onCommitMessageDelta,
      deps.signal ? { signal: deps.signal } : {});
  } catch (error) {
    if (error instanceof GitCommitMessageError) {
      if (error.code !== "cancelled") logUpstreamError("git-commit-message-result", { code: error.code });
      throw error;
    }
    checkCancellation();
    throw new GitCommitMessageError("request_failed");
  }
  checkCancellation();
  return {
    message,
    candidateModelId,
    modelId: route.modelId,
    providerName: route.provider.name,
    role: COMMIT_MESSAGE_ROLE,
  };
}

export async function handleGitCommit(
  request: GitCommitRequest,
  deps: {
    providerStore: ProviderStore;
    agentOrchestrationStore: AgentOrchestrationStore;
    gitSettingsStore: GitSettingsStore;
    pricingCache: ModelsDevPricingCache;
    run?: GitRunner;
    fetcher?: typeof fetch;
  },
): Promise<GitCommitResult> {
  if (!request.message?.trim() && !request.modelSelection) {
    requireCommitCandidateModelId(request.candidateModelId);
  }
  const run = deps.run ?? defaultGitRunner;
  let message = request.message?.trim() ?? "";
  let generated = false;
  let candidateModelId: string | undefined;
  let modelId: string | undefined;

  if (!message) {
    const generatedResult = await handleGitGenerateCommitMessage(request, deps);
    message = generatedResult.message;
    generated = true;
    candidateModelId = generatedResult.candidateModelId;
    modelId = generatedResult.modelId;
  }

  // An implicit draft must succeed before any Git mutation.
  await stageChanges(request.workspacePath, { includeUnstaged: request.includeUnstaged }, run);
  const commitSha = await createCommit(request.workspacePath, message, run);
  return {
    commitSha,
    message,
    generated,
    ...(candidateModelId && { candidateModelId }),
    ...(modelId && { modelId }),
    role: COMMIT_MESSAGE_ROLE,
  };
}

function requireCommitCandidateModelId(value: string | "auto" | undefined): asserts value is string {
  if (!value || value === "auto") {
    throw new Error("未指定 Git 提交模型，无法生成提交信息。请在提交窗口中选择生成模型。");
  }
}

export async function handleGitPush(
  request: GitPushRequest,
  run: GitRunner = defaultGitRunner,
): Promise<GitPushResult> {
  return pushChanges(request.workspacePath, request.branch ? { branch: request.branch } : {}, run);
}

export async function handleGitPull(
  request: GitPullRequest,
  run: GitRunner = defaultGitRunner,
): Promise<GitPullResult> {
  return pullChanges(request.workspacePath, request.branch ? { branch: request.branch } : {}, run);
}

export {
  checkoutGitBranch,
  createGitBranch,
  discardWorkspaceChanges,
  fetchFromOrigin,
  getGitCommitDetail,
  getGitWorkingTreeStatus,
  getWorkspaceDiff,
  getWorkspaceFileDiff,
  listGitCommits,
};
