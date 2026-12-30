import { afterAll, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CandidateCapabilities } from "../src/renderer/CandidateCapabilities";
import { allProtocolOptions, EndpointCompatSelect } from "../src/renderer/EndpointCompatSelect";
import { ProviderEndpointEditor } from "../src/renderer/ProviderEndpointEditor";
import {
  candidateWithEndpoint,
  changedEndpointIds,
  endpointAddress,
  endpointGroups,
  endpointLabel,
  isLoopbackTarget,
  modelsForEndpoint,
  moveCandidate,
  needsOriginConsent,
  patchEndpoint,
  protocolDefaults,
  providerErrorText,
  providerHasChanges,
  referenceList,
  safeOrigin,
} from "../src/renderer/candidate-model-controls";
import { i18n } from "../src/renderer/i18n";
import { API_COMPAT_THEME, type UpstreamApiCompat } from "../src/shared/api-compat";
import type { CandidateModelView, ProviderConfigInput, ProviderEndpoint } from "../src/shared/ipc";
import { candidateEndpoints, endpointGroup } from "../src/shared/provider-endpoints";

const custom: ProviderEndpoint = {
  id: "gateway",
  name: "Custom",
  apiCompat: "openai_images",
  baseUrl: "https://art.example/api/v2",
  requestPath: "",
  version: "v1",
  versionPolicy: "none",
  credentialOrigin: "https://art.example",
};
const provider: ProviderConfigInput = {
  id: "provider-a",
  name: "One provider",
  baseUrl: "https://api.example",
  apiCompat: "openai_chat_completions",
  defaultModel: "common",
  enabled: true,
  endpoints: [custom],
};
const candidate: CandidateModelView = {
  id: "a",
  providerId: "provider-a",
  modelId: "common",
  apiCompat: "openai_chat_completions",
  capabilities: ["chat"],
  displayName: "A",
  sortOrder: 2,
  createdAt: "",
  updatedAt: "",
  manualSpec: { contextTokens: 8192, inputPerM: 1 },
  modelsDevMapping: { providerKey: "p", modelId: "m" },
};
const vector = {
  ...candidate,
  id: "b",
  endpointId: "protocol:openai_embeddings",
  apiCompat: "openai_embeddings" as const,
  capabilities: ["embedding" as const],
};
const endpoints = candidateEndpoints(provider, "Default");
const endpoint = (apiCompat: UpstreamApiCompat) =>
  endpoints.find((item) => item.id === "protocol:" + apiCompat)!;

describe("provider candidate controls", () => {
  const initialLanguage = i18n.language;
  afterAll(async () => {
    await i18n.changeLanguage(initialLanguage);
  });

  test("default identifies the actual protocol; fixed and custom choices stay grouped and distinct", () => {
    expect(endpointLabel(endpoints[0]!)).toBe("Default · OpenAI Chat");
    expect(endpointLabel(endpoint("openai_chat_completions"))).toBe("OpenAI Chat");
    expect(endpointLabel(custom)).toBe("Custom · OpenAI Images");
    expect(allProtocolOptions.map((item) => item.apiCompat).sort()).toEqual(
      Object.keys(API_COMPAT_THEME).sort(),
    );
    expect(new Set(allProtocolOptions.map((item) => endpointGroup(item.apiCompat)))).toEqual(
      new Set(endpointGroups),
    );
    expect(endpointGroup("openai_embeddings")).toBe("triage");
    expect(endpointGroup("gemini_interactions_video")).toBe("video_generation");
    expect(endpointLabel(endpoint("gemini_interactions_video"))).toBe("Gemini Interactions · Omni");
    expect(candidateWithEndpoint(candidate, endpoint("gemini_interactions_video"), false).capabilities)
      .toEqual(["video_generation"]);
  });

  test("batch filtering and moves use the selected endpoint and stable IDs, not the model name", () => {
    const rows = [candidate, vector];
    const models = [{ id: "common" }, { id: "new" }, { id: " common " }, { id: " " }];
    expect(modelsForEndpoint(models, rows, "default")).toEqual([{ id: "new" }]);
    expect(modelsForEndpoint(models, rows, vector.endpointId)).toEqual([{ id: "new" }]);
    expect(modelsForEndpoint(models, rows, custom.id)).toEqual([{ id: "common" }, { id: "new" }]);
    expect(moveCandidate(rows, "b", -1)).toEqual(["b", "a"]);
    expect(moveCandidate(rows, "a", -1)).toEqual(["a", "b"]);
    expect(rows[0]?.id).toBe("a");
  });

  test("switching retains identity and spec; a separate use receives an independent ID and order", () => {
    const switched = candidateWithEndpoint(candidate, endpoint("openai_embeddings"), false);
    expect(switched).toMatchObject({
      id: "a",
      providerId: provider.id,
      modelId: "common",
      sortOrder: 2,
      displayName: "A",
      endpointId: vector.endpointId,
      capabilities: ["embedding"],
      manualSpec: candidate.manualSpec,
      modelsDevMapping: candidate.modelsDevMapping,
    });
    expect(switched).not.toHaveProperty("baseUrl");
    const copy = candidateWithEndpoint(candidate, custom, true);
    expect(copy).not.toHaveProperty("id");
    expect(copy).not.toHaveProperty("sortOrder");
    expect(copy.capabilities).toEqual(["image_generation"]);
    expect(candidateWithEndpoint(candidate, endpoints[0]!, false).capabilities).toEqual(["chat"]);
    const rebind = candidateWithEndpoint(
      { ...candidate, capabilities: ["triage"] },
      endpoint("openai_responses"),
      false,
    );
    expect(rebind.capabilities).toEqual(["triage"]);
    expect(candidate.capabilities).toEqual(["chat"]);
  });

  test("eligibility and capability copy are protocol-based in both languages", async () => {
    for (const locale of ["zh-CN", "en-US"]) {
      await i18n.changeLanguage(locale);
      const text = (protocol: UpstreamApiCompat) =>
        renderToStaticMarkup(<CandidateCapabilities protocol={protocol} />);
      expect(text("openai_images")).not.toContain(i18n.t("candidateModels.capability.image_edit"));
      expect(text("openai_images")).toContain(i18n.t("candidateModels.capability.image_generation"));
      expect(text("system_one")).not.toContain(i18n.t("candidateModels.capability.chat"));
      expect(text("doubao_asr_realtime")).toContain(i18n.t("candidateModels.realtime"));
      expect(text("doubao_asr_file")).toContain(i18n.t("candidateModels.audioFile"));
      expect(text("gemini_interactions")).toContain(i18n.t("candidateModels.voiceGemini"));
      expect(
        renderToStaticMarkup(
          <CandidateCapabilities protocol="openai_images" capabilities={["image_edit"]} />,
        ),
      ).not.toContain(i18n.t("candidateModels.capability.image_generation"));
      const select = renderToStaticMarkup(
        <EndpointCompatSelect
          options={allProtocolOptions}
          activeApiCompat="doubao_tts_v3"
          onChange={() => {}}
        />,
      );
      expect(select).toContain('role="combobox"');
      expect(select).toContain("Doubao TTS · 3.0");
    }
  });

  test("reference notices localize known feature names without editing the assistant's name", () => {
    const t = i18n.getFixedT("en-US");
    expect(referenceList(["语音合成 · Test", "小林 · 记忆与知识库", "语音合成 · Test"], t)).toBe(
      "Speech synthesis · Test, 小林 · Memory and knowledge base",
    );
  });

  test("a custom host is explicitly authorized, URL changes invalidate consent, in-use removal is disabled", () => {
    const moved = patchEndpoint(custom, { baseUrl: "https://next.example/api/v2" });
    expect(moved.credentialOrigin).toBeUndefined();
    expect(patchEndpoint(custom, { versionPolicy: "append" }).credentialOrigin).toBeUndefined();
    expect(patchEndpoint(custom, { apiCompat: "openai_compatible_images" }).credentialOrigin).toBeUndefined();
    expect(patchEndpoint(custom, { name: "Renamed" }).credentialOrigin).toBe(custom.credentialOrigin);
    const markup = renderToStaticMarkup(
      <ProviderEndpointEditor
        candidates={[{ ...candidate, endpointId: custom.id }]}
        endpoints={[moved]}
        baseUrl={provider.baseUrl}
        disabled={false}
        onChange={() => {}}
      />,
    );
    expect(markup).toContain("https://next.example/api/v2");
    expect(markup).not.toContain("https://art.example");
    expect(markup).toContain("provider-endpoint-consent");
    expect(markup).toContain('class="mcp-uninstall-button" disabled=""');
  });

  test("unsaved credentials prevent testing; material target changes alone trigger affected binding checks", () => {
    expect(providerHasChanges({ ...provider, apiKey: "replacement" }, provider)).toBe(true);
    const renamed = { ...provider, endpoints: [{ ...custom, name: "New name" }] };
    expect(providerHasChanges(renamed, provider)).toBe(true);
    expect(changedEndpointIds(provider, renamed).size).toBe(0);
    const ids = changedEndpointIds(provider, { ...provider, baseUrl: "https://changed.example" });
    expect(ids.has("default")).toBe(true);
    expect(ids.has("protocol:openai_embeddings")).toBe(true);
    expect(ids.has("gateway")).toBe(false);
    expect(changedEndpointIds(provider, { ...provider, endpoints: [] })).toEqual(new Set(["gateway"]));
  });

  test("revoking consent on the same saved target is allowed; new or edited hosts require consent", () => {
    const { credentialOrigin, ...revoked } = custom;
    expect(credentialOrigin).toBe("https://art.example");
    expect(needsOriginConsent(provider, provider.baseUrl, revoked)).toBe(false);
    expect(needsOriginConsent(provider, provider.baseUrl, { ...revoked, id: "another" })).toBe(true);
    expect(needsOriginConsent(provider, provider.baseUrl, { ...revoked, requestPath: "route" })).toBe(true);
    expect(needsOriginConsent(provider, "https://new.invalid", revoked)).toBe(true);
    expect(isLoopbackTarget("http://127.0.0.1:8080/v1")).toBe(true);
    expect(isLoopbackTarget("https://127.0.0.1.example.org")).toBe(false);
  });

  test("addresses preserve gateways and errors omit keys, credentials and query strings", () => {
    expect(safeOrigin("https://user:secret@a.example")).toBeUndefined();
    expect(safeOrigin("https://a.example/?token=secret")).toBeUndefined();
    expect(safeOrigin("https://a.example:9000/a")).toBe("https://a.example:9000");
    expect(endpointAddress(custom)).toBe("https://art.example/api/v2");
    expect(endpointAddress(endpoint("doubao_asr_realtime"))).toBe(provider.baseUrl);
    expect(protocolDefaults("gemini_interactions").version).toBe("v1beta");
    expect(protocolDefaults("doubao_tts_sse").versionPolicy).toBe("none");
    expect(endpointAddress({ ...custom, requestPath: "../bad" })).toBeUndefined();
    const error = providerErrorText(
      "bad request https://user:secret@host.example/api?token=secret Bearer secret; apiKey=secret otherKey",
      "otherKey",
    );
    expect(error).toContain("bad request");
    expect(error).not.toMatch(/secret|otherKey|token=|user:/);
  });
});
