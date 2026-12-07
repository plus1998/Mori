/**
 * Live smoke test for Doubao (Volcengine) speech recognition (realtime & recorded-file).
 *
 * Requires a Doubao speech API key via ECO_DOUBAO_ASR_API_KEY, DOUBAO_ASR_API_KEY,
 * ECO_DOUBAO_TTS_API_KEY, or apps/desktop/.local/doubao-asr-api-key.
 * The key is from 控制台 > 豆包语音 > API Key 管理, not an Ark API key.
 *
 *   bun run scripts/asr-doubao-smoke.ts path/to/sample.wav
 *   ECO_DOUBAO_ASR_MODEL=volc.seedasr.auc bun run scripts/asr-doubao-smoke.ts path/to/sample.wav
 */
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transcribeAsr } from "../src/main/asr-client";
import { DOUBAO_ASR_DEFAULT_ENDPOINT, DOUBAO_ASR_REALTIME_MODEL } from "../src/shared/asr";

function resolveApiKey(): string | undefined {
  const fromEnv =
    process.env.ECO_DOUBAO_ASR_API_KEY?.trim() ||
    process.env.DOUBAO_ASR_API_KEY?.trim() ||
    process.env.ECO_DOUBAO_TTS_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const localDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".local");
  for (const name of ["doubao-asr-api-key", "doubao-tts-api-key"]) {
    const candidate = path.join(localDir, name);
    if (existsSync(candidate)) {
      const value = readFileSync(candidate, "utf8").trim();
      if (value) return value;
    }
  }
  return undefined;
}

const audioPath = process.argv[2]?.trim();
if (!audioPath) {
  console.error("Usage: bun run scripts/asr-doubao-smoke.ts <path-to-audio-file>");
  process.exit(1);
}

const apiKey = resolveApiKey();
if (!apiKey) {
  console.error(
    "Missing Doubao speech API key. Set ECO_DOUBAO_ASR_API_KEY or write it to apps/desktop/.local/doubao-asr-api-key.",
  );
  process.exit(1);
}

const bytes = await fs.readFile(audioPath);
const model = process.env.ECO_DOUBAO_ASR_MODEL?.trim() || DOUBAO_ASR_REALTIME_MODEL;
const endpoint = process.env.ECO_DOUBAO_ASR_ENDPOINT?.trim() || DOUBAO_ASR_DEFAULT_ENDPOINT;
const systemPrompt = process.env.ECO_DOUBAO_ASR_PROMPT?.trim() || "";

try {
  const result = await transcribeAsr(
    {
      endpoint,
      apiMode: "doubao",
      model,
      systemPrompt,
      apiKey,
    },
    {
      audioWavBase64: bytes.toString("base64"),
      filename: path.basename(audioPath),
    },
  );
  console.log("Doubao ASR smoke passed:", JSON.stringify({ model, text: result.text }, null, 2));
} catch (error) {
  console.error("Doubao ASR smoke failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
}
