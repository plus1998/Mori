import { isCodexSubagentReasoningEffort } from "../shared/project-subagent-config";
import type { CodexLoginSubagentModel } from "../shared/project-subagent-settings";
import type { CodexCatalogModelView } from "../shared/models";
import { codexCatalogCandidateId } from "./candidate-model-defaults";

/** The model list is not proof of a particular account's product entitlement.
 * The saved account remains the parent's, and native failures never re-route. */
export function codexSubagentModelsFromMainCatalog(
  entries: readonly CodexCatalogModelView[],
): CodexLoginSubagentModel[] {
  return entries.filter(entry => !entry.hidden).map(entry => {
    const supported = [...new Set(entry.reasoningEfforts.filter(isCodexSubagentReasoningEffort))];
    const fallback = isCodexSubagentReasoningEffort(entry.defaultReasoningEffort) &&
      supported.includes(entry.defaultReasoningEffort) ? entry.defaultReasoningEffort : undefined;
    return { id: codexCatalogCandidateId(entry.modelId), modelId: entry.modelId, displayName: entry.displayName,
      ...(supported.length ? { supportedReasoningEfforts: supported } : {}),
      ...(fallback ? { defaultReasoningEffort: fallback } : {}),
    };
  });
}

/** The popover does not await this disk load. Concurrent reads share it, and
 * the main picker's explicitly managed refresh remains the only online path. */
export function createCodexSharedCatalogWarmup(
  loadLocal: () => Promise<readonly CodexCatalogModelView[]>,
  onLoaded: () => void,
  onError: (error: unknown) => void,
): () => void {
  let started = false;
  return () => {
    if (started) return;
    started = true;
    void Promise.resolve().then(loadLocal).then(models => {
      if (models.length) onLoaded();
    }).catch(onError);
  };
}
