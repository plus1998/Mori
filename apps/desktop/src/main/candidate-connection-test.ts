import {
  API_COMPAT_THEME,
  isMediaApiCompat,
  MEDIA_PROTOCOLS,
  supportsModelCapability,
} from "../shared/api-compat";
import type { TestProviderConnectionResult } from "../shared/models";
import { assertEndpointCredentialOrigin } from "../shared/provider-endpoints";
import type { MediaCandidateService, ResolvedMediaCandidate } from "./media-candidates";
import { testProviderConnection } from "./provider-models";
import type { ProviderStore } from "./provider-store";

async function probeMedia(route: ResolvedMediaCandidate, signal: AbortSignal) {
  switch (MEDIA_PROTOCOLS[route.apiCompat].type) {
    case "asr":
      return (await import("./asr-client")).testAsrCandidate(route, signal);
    case "tts":
      return (await import("./tts-client")).testTtsCandidate(route, signal);
    case "video_generation":
      if (route.apiCompat === "gemini_interactions_video")
        return (await import("./gemini-video-client")).testGeminiVideoConnection(route, signal);
      return (await import("./seedance-client")).testSeedanceConnection(route, signal);
    case "image_generation":
      return (await import("./image-generation-client")).testImageCandidate(route, signal);
  }
}

export async function testSavedCandidateConnection(
  providers: ProviderStore,
  media: Pick<MediaCandidateService, "resolve">,
  id: string,
  options: {
    confirmedBillable?: boolean;
    fetcher?: typeof fetch;
    mediaProbe?: typeof probeMedia;
  } = {},
): Promise<TestProviderConnectionResult> {
  let secret = "";
  let proxy = "";
  const redact = (message: string) => {
    let safe = message;
    for (const value of [secret, proxy]) if (value) safe = safe.replaceAll(value, "[redacted]");
    return safe.replace(/(https?:\/\/)[^/@\s]+@/gi, "$1").slice(0, 400);
  };
  try {
    const model = providers.getCandidateModel(id);
    const provider = model && providers.getProvider(model.providerId);
    if (!model || !model.apiCompat || !model.baseUrl || !provider?.enabled) {
      throw new Error("候选模型或服务商已停用或移除，请检查设置。");
    }
    const apiCompat = model.apiCompat;
    assertEndpointCredentialOrigin(provider, model);
    if (isMediaApiCompat(apiCompat)) {
      if (MEDIA_PROTOCOLS[apiCompat].type !== "video_generation" && options.confirmedBillable !== true) {
        throw new Error("多媒体测试可能产生费用，请在候选模型卡片上确认测试内容。");
      }
      const type = MEDIA_PROTOCOLS[apiCompat].type;
      const capability =
        type === "image_generation" && !supportsModelCapability(model, type) ? "image_edit" : type;
      const route = media.resolve(model.id, capability);
      secret = route.apiKey;
      proxy = route.proxyUrl || "";
      await (options.mediaProbe ?? probeMedia)(route, AbortSignal.timeout(90_000));
      return { ok: true, reply: API_COMPAT_THEME[apiCompat].label + " ✓" };
    }
    // Only the main process may substitute stored credentials into a custom address.
    const saved = providers.getProviderWithSecret(provider.id);
    if (!saved) throw new Error("此服务商已移除。");
    secret = saved.apiKey;
    proxy = saved.upstreamProxyUrl || "";
    if (apiCompat === "openai_embeddings") {
      const { embeddingBaseURL, embeddings } = await import("./embedding-client");
      const baseURL = embeddingBaseURL(model.baseUrl, model.requestPath, model.version, model.versionPolicy);
      const result = await embeddings(
        { baseURL, model: model.modelId, dimension: 0 },
        () => ({ apiKey: secret, proxyUrl: proxy }),
        AbortSignal.timeout(20_000),
        options.fetcher,
      ).embedQuery("Mori");
      return { ok: true, reply: "Embedding · " + result.length };
    }
    const result = await testProviderConnection(
      providers,
      {
        baseUrl: model.baseUrl,
        requestPath: model.requestPath ?? "",
        version: model.version || "v1",
        apiCompat,
        apiKey: secret,
        defaultModel: model.modelId,
        thinkingEffort: "off",
        ...(proxy ? { upstreamProxyUrl: proxy } : {}),
      },
      options.fetcher ?? fetch,
    );
    return result.ok ? { ok: true, reply: redact(result.reply) } : { ok: false, error: redact(result.error) };
  } catch (error) {
    return {
      ok: false,
      error: redact(error instanceof Error ? error.message : "模型连接测试失败，请检查协议及访问凭据。"),
    };
  }
}
