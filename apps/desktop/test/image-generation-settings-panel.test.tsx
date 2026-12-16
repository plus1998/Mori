import { expect, test } from "bun:test";
import { createElement } from "react";
import { imageCandidateModelLabel } from "../src/renderer/ImageGenerationApiModels";
import { ImageGenerationSettingsPanel } from "../src/renderer/ImageGenerationSettingsPanel";
import type {
  ImageGenerationProfileSnapshot,
  ImageGenerationSettingsSnapshot,
} from "../src/shared/image-generation";
import type { MediaCandidateOption } from "../src/shared/media-candidates";
import { renderLocalized } from "./i18n-test";

function profile(
  overrides: Partial<ImageGenerationProfileSnapshot> & { id: string },
): ImageGenerationProfileSnapshot {
  return {
    name: "Profile",
    provider: "openai_compatible",
    endpoint: "https://example.com/v1",
    model: "gpt-image-2",
    chatModel: "",
    supportsImageToImage: true,
    hasApiKey: true,
    createdAt: "2026-08-03T00:00:00.000Z",
    updatedAt: "2026-08-03T00:00:00.000Z",
    ...overrides,
  };
}

const settings: ImageGenerationSettingsSnapshot = {
  enabled: true,
  approvalMode: "always_ask",
  activeProfileId: "p1",
  apiKeyEncryptionAvailable: true,
  profiles: [
    profile({ id: "p1", name: "GPT-image-2", model: "gpt-image-2" }),
    profile({
      id: "p2",
      name: "Google AI Studio",
      provider: "gemini",
      model: "gemini-2.5-flash-image",
      supportsImageToImage: false,
    }),
  ],
};

test("API mode offers only global provider/model choices and hides every legacy provider profile", () => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings,
      onChange: () => {},
      onError: () => {},
      ...{
        centerServerSyncVisible: true,
        onSyncDomain: () => {
          throw new Error("Unexpected drawing sync");
        },
      },
    }),
    "en-US",
  );
  expect(markup).toContain("Creative Drawing");
  expect(markup).toContain("API models");
  expect(markup).toContain("Manage providers");
  expect(markup).toContain("Text-to-image model · Provider");
  expect(markup).toContain("Image editing model · Model");
  expect(markup).not.toContain("Google AI Studio");
  expect(markup).not.toContain("Add profile");
  expect(markup).not.toContain("Sync with cloud");
  expect(markup).not.toContain("Base URL");
  expect(markup).not.toContain("In use");
  expect(markup).not.toMatch(/[\u3400-\u9fff]/u);
});

test("an inactive, unconfigured API source has no error alert and never enables itself", () => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: {
        ...settings,
        enabled: false,
        profiles: [
          profile({ id: "p1", name: "Default OpenAI", candidateUnavailable: true, hasApiKey: false }),
        ],
      },
      onChange: () => {},
      onError: () => {},
    }),
    "zh-CN",
  );
  const toggle = markup.match(/<button(?=[^>]*role="switch")(?=[^>]*aria-checked="false")[^>]*>/)?.[0];
  expect(toggle).toContain("disabled");
  expect(markup).toContain("管理服务商");
  expect(markup).not.toContain("Default OpenAI");
  expect(markup).not.toContain("browser-settings-error");
  expect(markup).not.toContain("添加配置");
});

test("Login goes directly to its account pool and preserves the existing Codex method", () => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: {
        ...settings,
        apiKeyEncryptionAvailable: false,
        activeProfileId: "login",
        profiles: [
          ...settings.profiles,
          profile({
            id: "login",
            name: "Old login profile",
            provider: "codex",
            model: "gpt-image-2.6-flare",
            chatModel: "gpt-6.1-sol",
            hasApiKey: false,
          }),
        ],
      },
      onChange: () => {},
      onError: () => {},
      onManageAccounts: () => {},
    }),
    "en-US",
  );
  expect(markup).toContain('data-value="chatgpt_login"');
  expect(markup).toContain('data-value="codex"');
  expect(markup).toContain("ChatGPT Login account pool");
  expect(markup).toContain("Manage login accounts");
  expect(markup).toContain("Plus / Team / Pro");
  expect(markup).not.toContain("Old login profile");
  expect(markup).not.toContain("Add profile");
  expect(markup).not.toContain("2 profiles");
  expect(markup).not.toMatch(/[\u3400-\u9fff]/u);
});

test("API mode hides the Login account pool and old local profile names", () => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: {
        ...settings,
        profiles: [
          ...settings.profiles,
          profile({ id: "login", name: "Legacy web profile", provider: "chatgpt_web" }),
        ],
      },
      onChange: () => {},
      onError: () => {},
    }),
    "en-US",
  );
  expect(markup).toContain("API models");
  expect(markup).not.toContain("Legacy web profile");
  expect(markup).not.toContain("ChatGPT Login account pool");
});

test.each([
  "chatgpt_web",
  "codex",
] as const)("%s exposes the saved chat model and only Codex image choices", (provider) => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: {
        ...settings,
        activeProfileId: "login",
        profiles: [
          profile({
            id: "login",
            provider,
            chatModel: "gpt-5.5",
            model: provider === "codex" ? "gpt-image-2.5-sunburst" : "",
            hasApiKey: false,
          }),
        ],
      },
      onChange: () => {},
      onError: () => {},
    }),
    "en-US",
  );
  expect(markup).toContain('data-option-value="gpt-5.5" data-option-selected="true"');
  expect(markup).toContain('aria-busy="true"');
  expect(markup).not.toContain('data-option-value="gpt-6-luna"');
  expect(markup).not.toContain('type="radio"');
  if (provider === "codex") {
    expect(markup).toContain('class="image-generation-model-select"');
    expect(markup).toMatch(/aria-label="gpt-image-2.5-sunburst"[^>]*aria-haspopup="listbox"/);
    expect(markup).toContain("gpt-image-2.5-sunburst.png");
    for (const model of ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gpt-image-2.6-flare"]) {
      expect(markup).toContain(`<option value="${model}">`);
    }
    expect(markup).toContain("model_not_found");
  } else {
    expect(markup).not.toContain('role="radiogroup"');
    expect(markup).not.toContain("gpt-image-");
    expect(markup).toContain("Refresh models");
    expect(markup).toContain("Fetched automatically once");
  }
});

test("renders approval mode selector with always_ask and always_allow options", () => {
  const enMarkup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: { ...settings, approvalMode: "always_allow" },
      onChange: () => {},
      onError: () => {},
    }),
    "en-US",
  );
  expect(enMarkup).toContain("Approval");
  expect(enMarkup).toContain("Always ask");
  expect(enMarkup).toContain("Always allow");
  expect(enMarkup).toContain('data-option-value="always_allow" data-option-selected="true"');
  expect(enMarkup).not.toMatch(/[\u3400-\u9fff]/u);

  const zhMarkup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: { ...settings, approvalMode: "always_ask" },
      onChange: () => {},
      onError: () => {},
    }),
    "zh-CN",
  );
  expect(zhMarkup).toContain("审批");
  expect(zhMarkup).toContain("始终询问");
  expect(zhMarkup).toContain("始终允许");
  expect(zhMarkup).toContain('data-option-value="always_ask" data-option-selected="true"');
});

test("API choice guidance and capability labels are localized", () => {
  const markup = (locale: "en-US" | "zh-CN") =>
    renderLocalized(
      createElement(ImageGenerationSettingsPanel, {
        settings,
        onChange: () => {},
        onError: () => {},
      }),
      locale,
    );
  const en = markup("en-US");
  expect(en).toContain("Manage providers, keys, and endpoints in Providers.");
  expect(en).toContain("You can reuse the text-to-image model if it supports editing.");
  expect(en).not.toContain("Secure system storage");
  expect(en).not.toMatch(/[\u3400-\u9fff]/u);
  const zh = markup("zh-CN");
  expect(zh).toContain("图生图模型");
  expect(zh).toContain("可以复用");
});

test("same model IDs at different provider endpoints are selectable by distinct labels", () => {
  const option: MediaCandidateOption = {
    providerId: "studio",
    providerName: "Studio",
    candidateModelId: "one",
    modelId: "gpt-image-2",
    displayName: "Image 2",
    endpointId: "a",
    endpointName: "OpenAI Images",
    endpoint: "https://fixture.invalid/a",
    apiCompat: "openai_images",
    capabilities: ["image_generation"],
  };
  const second = {
    ...option,
    candidateModelId: "two",
    endpointId: "b",
    endpoint: "https://fixture.invalid/b",
  };
  expect(imageCandidateModelLabel(option, [option])).toBe("Image 2 (gpt-image-2)");
  expect(imageCandidateModelLabel(option, [option, second])).toBe(
    "Image 2 (gpt-image-2) · OpenAI Images · https://fixture.invalid/a",
  );
  expect(imageCandidateModelLabel(second, [option, second])).toEndWith("https://fixture.invalid/b");
});

test.each(["api", "chatgpt_login"] as const)("ignores previous drawing bindings in %s mode", (source) => {
  const markup = renderLocalized(
    createElement(ImageGenerationSettingsPanel, {
      settings: {
        ...settings,
        activeProfileId: source === "api" ? "current" : "login",
        profiles: [
          profile({ id: "current", name: "Current API setup", candidateModelId: "live" }),
          profile({ id: "previous", name: "Previous linked drawing", candidateModelId: "blocked" }),
          profile({ id: "detached", name: "Previous unlinked drawing", disconnected: true }),
          profile({ id: "login", name: "Previous login", provider: "chatgpt_web" }),
        ],
      },
      onChange() {},
      onError() {},
    }),
    "en-US",
  );
  expect(markup).not.toContain("Previous model bindings");
  expect(markup).not.toContain("Previous linked drawing");
  expect(markup).not.toContain("Previous unlinked drawing");
  expect(markup).not.toContain("Manage binding for Previous login");
  expect(markup).not.toContain("Add profile");
  expect(markup.includes("Unlink text-to-image model")).toBe(source === "api");
  expect(markup).not.toContain("Manage binding for Current API setup");
});
