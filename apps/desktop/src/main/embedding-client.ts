import { withModelFetch } from "./provider-models";

export function embeddingBaseURL(baseUrl: string, requestPath = "", version = "v1", versionPolicy?: "append" | "none") {
  const root = normalizeEndpoint(baseUrl.replace(/\/+$/, "") + requestPath);
  return versionPolicy === "none" || root.endsWith("/" + version) ? root : normalizeEndpoint(root + "/" + version);
}

export type ResolveEmbeddingProvider = (
  candidateModelId: string,
  model: string,
  baseURL: string,
) => { apiKey: string; proxyUrl: string | undefined };

export interface Config {
  baseURL: string;
  model: string;
  dimension: number;
  candidateModelId?: string;
  encryptedKey?: string;
}

export function normalizeEndpoint(raw: string): string {
  const url = new URL(raw.trim());
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error("请填写 Embedding 服务的 Base URL，不要包含凭据、查询参数或片段。");
  return url.href.replace(/\/+$/, "").replace(/\/embeddings$/, "");
}

function embeddingEndpoint({ baseURL, model }: Config) {
  const { origin, hostname, pathname } = new URL(baseURL);
  const bailian =
    (hostname.endsWith(".maas.aliyuncs.com") || /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(hostname)) &&
    ["/compatible-mode/v1", "/api/v1"].includes(pathname);
  // Only select the native protocol for official endpoints. Never redirect a
  // configured gateway's credentials or try another service after an error.
  if (bailian && /^tongyi-embedding-vision-(flash|plus)(?:-2026-03-06)?$/.test(model)) {
    return {
      url: origin + "/api/v1/services/embeddings/multimodal-embedding/multimodal-embedding",
      multimodal: true,
      batchSize: 20,
    };
  }
  return {
    url: (bailian ? origin + "/compatible-mode/v1" : baseURL) + "/embeddings",
    multimodal: false,
    batchSize: bailian ? 10 : 32,
  };
}

type EmbeddingRow = { index: number; embedding: number[] };

// The SDK's LangChain adapter accepts these two methods. Use fetch so a local
// endpoint needs no dummy authorization and cannot inherit OPENAI_API_KEY.
export function embeddings(
  config: Config,
  credentials: () => { apiKey: string; proxyUrl?: string | undefined },
  signal: AbortSignal,
  fetcherOverride?: typeof fetch,
) {
  const endpoint = embeddingEndpoint(config);
  const target = { apiCompat: "openai_embeddings" as const, baseUrl: endpoint.url };
  async function embed(input: string | string[]): Promise<number[][]> {
    const texts = Array.isArray(input) ? input : [input];
    const body = endpoint.multimodal
      ? { model: config.model, input: { contents: texts.map((text) => ({ text })) } }
      : { model: config.model, input, encoding_format: "float" };
    const { apiKey: key, proxyUrl } = credentials();
    const result = await withModelFetch(target, proxyUrl, fetcherOverride ?? fetch, async (fetcher) => {
      const response = await fetcher(endpoint.url, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      if (!response.ok) {
        // Error messages may echo the submitted memory or API key.
        const error = (await response.json().catch(() => null)) as {
          code?: unknown;
          error?: { code?: unknown };
        } | null;
        const code = error?.code ?? error?.error?.code;
        const detail =
          typeof code === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(code) && !code.startsWith("sk-")
            ? ` · ${code}`
            : "";
        throw new Error(`Embedding 请求失败（HTTP ${response.status}${detail}）`);
      }
      return (await response.json().catch(() => {
        throw new Error("Embedding 服务未返回有效 JSON。");
      })) as { data?: EmbeddingRow[]; output?: { embeddings?: EmbeddingRow[] } };
    });
    const data = endpoint.multimodal ? result?.output?.embeddings : result?.data;
    if (!Array.isArray(data) || data.length !== texts.length)
      throw new Error("Embedding 服务返回的向量数量异常。");
    return data
      .sort((a, b) => a.index - b.index)
      .map(({ index, embedding: vector }, i) => {
        if (data.length > 1 && index !== i) throw new Error("Embedding 服务返回的向量序号异常。");
        if (!Array.isArray(vector) || !vector.every(Number.isFinite) || !vector.some((n) => n !== 0))
          throw new Error("Embedding 服务返回了无效向量。");
        if (config.dimension && vector.length !== config.dimension)
          throw new Error("向量维度已变化，请重新保存 Mem0 配置以重建索引。");
        return vector;
      });
  }
  // Mem0 infer:false adds one item at a time. Pre-embed a small batch during
  // migration while retaining a distinct Mori ID and metadata per add.
  const batch = new Map<string, number[]>();
  return {
    batchSize: endpoint.batchSize,
    async withBatch(texts: string[], write: () => Promise<void>) {
      if (texts.length > 1) {
        const vectors = await embed(texts);
        texts.forEach((text, i) => batch.set(text, vectors[i]!));
      }
      try {
        await write();
      } finally {
        batch.clear();
      }
    },
    embedQuery: async (text: string) => batch.get(text) ?? (await embed(text))[0]!,
    embedDocuments: (texts: string[]) => embed(texts),
  };
}
