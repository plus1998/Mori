import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComposerAcpModelTrigger } from "../../src/renderer/ComposerAcpModelTrigger";
import { ComposerMainModelPicker } from "../../src/renderer/ComposerMainModelPicker";
import type { ComposerHarnessControl } from "../../src/renderer/ComposerHarnessPicker";
import { buildComposerHarnessChoices, type ComposerHarnessId } from "../../src/renderer/composer-harness-options";
import { i18n } from "../../src/renderer/i18n";
import type { CodexModelCatalogSnapshot } from "../../src/shared/models";
import type { ModelRef } from "../../src/shared/agent-orchestration";
import "../../src/renderer/styles.css";
import "../../src/renderer/themes.css";

const fixtureParams = new URLSearchParams(location.search);
const pending = fixtureParams.get("pending");
const harnessFixture = fixtureParams.has("harness");
const harnessDraft = fixtureParams.has("harnessDraft");
const harnessCalls: { threadId: string; target: ComposerHarnessId }[] = [];
let finishHarnessSwitch: ((error?: Error) => void) | undefined;
const completeHarnessSwitch = (target: ComposerHarnessId) =>
  new Promise<void>((resolve, reject) => {
    harnessCalls.push({ threadId: "fixture-thread", target });
    finishHarnessSwitch = (error) => error ? reject(error) : resolve();
  });
let rejectOauthCatalog: ((error: Error) => void) | undefined;
let holdCatalogs = false;
let remoteModelReads = 0;
let selections = 0;
let lastSelection: ModelRef | undefined;
let loginModelId = "Login local model";
let finishLoginRefresh: ((error?: Error) => void) | undefined;
const readOnly = new URLSearchParams(location.search).has("readOnly");
const persistent = new URLSearchParams(location.search).has("persistent");
const never = () => new Promise<never>(() => {});
const catalog = (modelId: string): CodexModelCatalogSnapshot => ({
  models: [{ modelId, displayName: modelId, hidden: false, origin: "remote", reasoningEfforts: new URLSearchParams(location.search).has("fullEfforts")
    ? ["off", "low", "medium", "high", "xhigh", "max"] : persistent ? ["low", "high", "persistent"] : ["low", "high"],
    supportsFast: !new URLSearchParams(location.search).has("noFast") },
    ...(persistent ? [{ modelId: "other", displayName: "Other Login model", hidden: false, origin: "remote" as const, reasoningEfforts: ["low", "high"] }] : [])],
  status: { sourceUrl: "local-test", remoteCount: 1, manualCount: 0 },
});

// Deliberately pending dependencies verify that local catalogs render independently.
// Every API is local to this fixture; no SDK, quota service or model endpoint runs.
Object.assign(window, {
  eco: {
    async listGitCommitModelOptions() {
      if (pending === "custom") return never();
      if (new URLSearchParams(location.search).has("custom")) return {
        options: [{ providerId: "custom-provider", providerName: "Custom provider",
          modelId: "Login local model", modelLabel: "Custom local model", candidateModelId: "custom-model" }],
        savedCandidateModelId: "auto",
      };
      return { options: [], savedCandidateModelId: "auto" };
    },
    async listCandidateModels() { return [{ id: "custom-model", resolvedSupportsReasoning: true }]; },
    onOpenAIAccountsChanged() { return () => {}; },
    async openAIAccountsList() {
      const extraAccounts = new URLSearchParams(location.search).has("manyLoginAccounts")
        ? Array.from({ length: 5 }, (_, index) => ({
          id: `extra-login-account-${index + 1}`,
          name: `Extra Login account ${index + 1}`,
          isLoggedIn: true,
        })) : [];
      return [{ id: "login-account", name: "Local Login account", isLoggedIn: true }, ...extraAccounts];
    },
    async chatGptSubscriptionAccountsList() {
      if (pending === "oauth-accounts") return never();
      return [{ accountId: "oauth-account", displayName: "Local OAuth account", enabled: true, hasCredentials: true, status: "ready" }];
    },
    async getCodexModelCatalog() {
      return holdCatalogs ? never() : catalog(loginModelId);
    },
    async refreshCodexModelCatalog() {
      return new Promise<CodexModelCatalogSnapshot>((resolve, reject) => {
        finishLoginRefresh = (error) => {
          if (error) {
            reject(error);
            return;
          }
          loginModelId = "Login refreshed model";
          resolve(catalog(loginModelId));
        };
      });
    },
    async getChatGptModelCatalog() {
      return holdCatalogs ? never() : catalog("OAuth local model");
    },
    async chatGptSubscriptionAccountModelsList(accountId: string, force?: boolean) {
      if (accountId !== "oauth-account") throw new Error("Unexpected OAuth account");
      if (force || remoteModelReads === 0) remoteModelReads += 1;
      if (pending === "oauth-models") return new Promise((_resolve, reject) => { rejectOauthCatalog = reject; });
      const id = remoteModelReads === 1 ? "OAuth local model" : "OAuth refreshed model";
      return holdCatalogs ? never() : [{ id, displayName: id }];
    },
    async openAIAccountsQueryQuota() { return never(); },
    async openAIAccountsUltrafastModels() { return []; },
  },
  finishLoginRefresh: (fail: boolean) => finishLoginRefresh?.(fail ? new Error("Login refresh failed") : undefined),
  pickerRemoteModelReads: () => remoteModelReads,
  pickerSelections: () => selections,
  pickerLastSelection: () => lastSelection,
  pickerHarnessCalls: () => harnessCalls,
  finishHarnessSwitch: (fail: boolean) => finishHarnessSwitch?.(fail ? new Error("Fixture handoff refused") : undefined),
});

await i18n.changeLanguage(fixtureParams.get("lang") === "zh" ? "zh-CN" : "en-US");
document.documentElement.dataset.theme = fixtureParams.get("theme") === "dark" ? "dark" : "light";
function Fixture() {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [model, setModel] = useState<ModelRef>({ providerId: "openai", modelId: "Login local model", accountId: "login-account" });
  const [cursorModel, setCursorModel] = useState({ id: "gpt-test", displayName: "GPT test" });
  const [harness, setHarness] = useState<ComposerHarnessId>(fixtureParams.has("acp") ? "acp" : "codex");
  const [agyCacheReady, setAgyCacheReady] = useState(false);
  if (harnessFixture) {
    const control: ComposerHarnessControl = {
      current: harness,
      choices: buildComposerHarnessChoices({
        availability: {
          codex: { available: true }, claude: { available: true }, pi: { available: false },
          cursor: { available: true }, antigravity: { available: true },
        },
        hasGrokAccount: true,
        hasAntigravityAccount: true,
        hasAntigravityModel: agyCacheReady,
        hasConfiguredModel: () => true,
        loading: false,
        t: i18n.t,
      }),
      unavailableReason: fixtureParams.has("harnessBlocked") ? i18n.t("composer.harness.blocked") : undefined,
      existingConversation: !harnessDraft,
      onOpen: () => {
        if (fixtureParams.has("harnessAgyLocalCache")) setAgyCacheReady(true);
      },
      onSelect: async (target) => {
        if (!harnessDraft) await completeHarnessSwitch(target);
        setHarness(target);
      },
    };
    return <>
      <p data-fixture-history>Previous turn stays in this conversation</p>
      <div ref={anchorRef} style={{ position: "fixed", bottom: 20, left: 20, width: "min(860px, calc(100% - 40px))" }}>
        {harness === "acp" || harness === "antigravity" ? <ComposerAcpModelTrigger
          anchorRef={anchorRef}
          antigravity={harness === "antigravity"}
          harness={control}
          models={[cursorModel]}
          selectedModelId={cursorModel.id}
          onChange={() => { selections += 1; }}
        /> : <ComposerMainModelPicker
          key={harness}
          anchorRef={anchorRef}
          coreKind={harness}
          harness={control}
          model={harness === "codex" ? { ...model, thinkingEffort: model.thinkingEffort ?? "low" }
            : { providerId: "custom-provider", modelId: "Login local model", candidateModelId: "custom-model", thinkingEffort: "low" }}
          allowedCustomProviderIds={new Set(["custom-provider"])}
          onSelect={() => { selections += 1; }}
        />}
      </div>
    </>;
  }
  return <>
    <div ref={anchorRef} style={{ position: "fixed", bottom: 20, left: 20, width: 900 }}>
      <ComposerMainModelPicker anchorRef={anchorRef} coreKind="codex"
        model={model}
        allowModelRefresh
        readOnly={readOnly}
        onSelect={(choice) => { selections += 1; lastSelection = choice; setModel(choice); }} onAddProvider={() => {}} />
    </div>
    {new URLSearchParams(location.search).has("acp") ? <ComposerAcpModelTrigger
      anchorRef={anchorRef}
      models={[cursorModel]}
      onRefreshModels={() => setCursorModel({ id: "gpt-refreshed", displayName: "GPT refreshed" })}
      selectedModelId="gpt-test" readOnly={readOnly} onChange={() => { selections += 1; }} /> : null}
    <button type="button" onClick={() => rejectOauthCatalog?.(new Error("OAuth catalog read failed"))}>
      Fail OAuth catalog
    </button>
    <button type="button" onClick={() => { holdCatalogs = true; }}>Hold catalog reads</button>
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
