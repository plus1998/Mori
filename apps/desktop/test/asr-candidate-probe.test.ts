import { expect, test } from "bun:test";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { testAsrCandidate, transcribeAsr } from "../src/main/asr-client";
import { asrCandidateConfig } from "../src/main/asr-settings-store";
import type { ResolvedMediaCandidate } from "../src/main/media-candidates";
import type { AsrCandidateProtocol } from "../src/shared/asr";

const PRIMARY_KEY = "sample-credential";
const BASIC_WAV_BYTES = 32_044;

function candidate(endpoint: string, apiCompat: AsrCandidateProtocol): ResolvedMediaCandidate {
  return {
    candidateModelId: "id1",
    providerId: "p",
    providerName: "Loopback provider",
    endpointId: "path",
    endpointName: "Test",
    capabilities: ["asr"],
    endpoint,
    apiCompat,
    modelId: "not-an-encoded-protocol",
    apiKey: PRIMARY_KEY,
  };
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const buffers: Buffer[] = [];
  for await (const data of req) buffers.push(Buffer.from(data));
  return Buffer.concat(buffers);
}

function verifyWave(bytes: Buffer) {
  expect(bytes.length).toBe(BASIC_WAV_BYTES);
  expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
  expect(bytes.subarray(8, 12).toString()).toBe("WAVE");
  expect(bytes.readUInt32LE(24)).toBe(16_000);
  expect(bytes.subarray(44).every((byte) => byte === 0)).toBe(true);
}

const endpoints = {
  openai_audio_transcriptions: ["/audio/transcriptions"],
  openai_chat_audio: ["/chat/completions"],
  doubao_asr_flash: ["/api/v3/auc/bigmodel/recognize/flash"],
  doubao_asr_file: ["/api/v3/auc/bigmodel/submit", "/api/v3/auc/bigmodel/query"],
  doubao_asr_idle: ["/api/v3/auc/bigmodel/idle/submit", "/api/v3/auc/bigmodel/idle/query"],
} as const;

for (const [protocol, paths] of Object.entries(endpoints)) {
  test("ASR connection probe sends synthetic silence and validates " + protocol, async () => {
    const cases: (() => void)[] = [];
    const ids: (string | string[] | undefined)[] = [];
    const expectedCount = paths.length;
    let invalid = false;
    const upstream = http.createServer((req, res) => {
      void readBody(req)
        .then(async (body) => {
          const path = req.url;
          const headers = req.headers;
          if (invalid) {
            res.writeHead(200, { "Content-Type": "application/json", "x-api-status-code": "20000000" });
            res.end(
              JSON.stringify(
                protocol.startsWith("doubao_") ? { result: { utterances: [null] } } : { text: 17 },
              ),
            );
            return;
          }
          const i = cases.length / 2;
          cases.push(() => {
            expect(path).toBe("/preserved" + paths[i]);
            expect(req.method).toBe("POST");
          });
          if (protocol === "openai_audio_transcriptions") {
            const form = await new Response(body, {
              headers: { "Content-Type": String(headers["content-type"]) },
            }).formData();
            const audio = form.get("file") as File;
            const bytes = Buffer.from(await audio.arrayBuffer());
            cases.push(() => {
              expect(headers.authorization).toBe("Bearer " + PRIMARY_KEY);
              expect(["audio/wav", "audio/x-wav"]).toContain(audio.type);
              expect(form.get("model")).toBe("not-an-encoded-protocol");
              expect(form.get("prompt")).toBeNull();
              verifyWave(bytes);
            });
            res.end(JSON.stringify({ text: "" }));
            return;
          }
          if (protocol === "openai_chat_audio") {
            const payload = JSON.parse(body.toString());
            cases.push(() => {
              expect(headers.authorization).toBe("Bearer " + PRIMARY_KEY);
              expect(payload.messages).toHaveLength(1);
              const audio = payload.messages[0].content[0].input_audio.data;
              expect(audio).toStartWith("data:audio/wav;base64,");
              verifyWave(Buffer.from(audio.split(",")[1]!, "base64"));
            });
            res.end(JSON.stringify({ choices: [{ message: { content: "" } }] }));
            return;
          }
          ids.push(headers["x-api-request-id"]);
          const payload = JSON.parse(body.toString());
          const final = !path?.endsWith("/submit");
          cases.push(() => {
            expect(headers["x-api-key"]).toBe(PRIMARY_KEY);
            expect(headers["x-api-resource-id"]).toBe("not-an-encoded-protocol");
            if (path?.endsWith("/query")) expect(payload).toEqual({});
            else verifyWave(Buffer.from(payload.audio.data, "base64"));
          });
          // Fast/idle report provider-specific silence. Standard demonstrates an empty structured result.
          const code = final && protocol !== "doubao_asr_file" ? "20000003" : "20000000";
          res.writeHead(200, { "x-api-status-code": code });
          res.end(JSON.stringify(final ? { result: { text: "" } } : {}));
        })
        .catch(() => res.destroy());
    });
    const origin = await listen(upstream);
    try {
      const route = candidate(origin + "/preserved", protocol as AsrCandidateProtocol);
      await testAsrCandidate(route, AbortSignal.timeout(3500));
      expect(cases).toHaveLength(expectedCount * 2);
      for (const check of cases) check();
      if (protocol.startsWith("doubao")) {
        expect(ids).toHaveLength(expectedCount);
        expect(ids[0]).toBeTruthy();
        expect(new Set(ids).size).toBe(1);
      }
      invalid = true;
      await expect(testAsrCandidate(route, AbortSignal.timeout(3500))).rejects.toThrow("格式无效");
    } finally {
      await close(upstream);
    }
  });
}

test("ASR realtime probe requires a full exchange and sends only zero-valued audio", async () => {
  const upstream = http.createServer();
  const wss = new WebSocketServer({ server: upstream });
  const origin = await listen(upstream);
  type Call = { path?: string; key?: http.IncomingHttpHeaders[string]; audio: Buffer[]; events: string[] };
  const calls: Call[] = [];
  let invalid = false;
  wss.on("connection", (ws, req) => {
    const call: Call = {
      ...(req.url ? { path: req.url } : {}),
      ...(req.headers["x-api-key"] ? { key: req.headers["x-api-key"] } : {}),
      audio: [],
      events: [],
    };
    calls.push(call);
    ws.on("message", (message) => {
      const event = JSON.parse(String(message));
      call.events.push(event.type);
      if (event.type === "session.create") {
        ws.send(JSON.stringify({ type: invalid ? "session.closed" : "session.created" }));
      } else if (event.type === "input_audio_buffer.append") {
        call.audio.push(Buffer.from(event.audio, "base64"));
      } else if (event.type === "session.close") {
        ws.send(JSON.stringify({ type: "session.closed" }));
      }
    });
  });
  try {
    const route = candidate(origin + "/preserved", "doubao_asr_realtime");
    await testAsrCandidate(route, AbortSignal.timeout(3000));
    expect(calls[0]?.path).toBe("/preserved/api/v3/speech-to-text/realtime");
    expect(calls[0]?.key).toBe(PRIMARY_KEY);
    expect(calls[0]?.events[0]).toBe("session.create");
    expect(calls[0]?.events.at(-1)).toBe("session.close");
    const audio = Buffer.concat(calls[0]?.audio ?? []);
    expect(audio.byteLength).toBe(32_000);
    expect(audio.every((byte) => byte === 0)).toBe(true);
    invalid = true;
    await expect(testAsrCandidate(route, AbortSignal.timeout(3000))).rejects.toThrow("接收音频前");
  } finally {
    for (const socket of wss.clients) socket.terminate();
    wss.close();
    await close(upstream);
  }
});

test("ASR aborts polling without a follow-up request and does not follow redirects", async () => {
  let foreignCalls = 0;
  const unapproved = http.createServer((_req, res) => {
    foreignCalls++;
    res.writeHead(200).end();
  });
  const other = await listen(unapproved);
  let submitCount = 0;
  let queryCount = 0;
  let redirect = false;
  const controller = new AbortController();
  const stop = new Error("cancel ASR");
  const upstream = http.createServer((req, res) => {
    if (redirect) {
      res.writeHead(307, { Location: other + "/not-allowed" }).end();
      return;
    }
    if (req.url?.endsWith("/submit")) {
      submitCount++;
      res.writeHead(200, { "x-api-status-code": "20000000" }).end("{}");
      controller.abort(stop);
    } else {
      queryCount++;
      res.writeHead(200, { "x-api-status-code": "20000000" }).end("{}");
    }
  });
  const origin = await listen(upstream);
  try {
    const config = asrCandidateConfig(candidate(origin, "doubao_asr_idle"));
    await expect(
      transcribeAsr(config, { audioWavBase64: "AQID" }, { signal: controller.signal }),
    ).rejects.toBe(stop);
    expect(submitCount).toBe(1);
    expect(queryCount).toBe(0);
    redirect = true;
    await expect(transcribeAsr(config, { audioWavBase64: "AQID" }, { timeoutMs: 2000 })).rejects.toThrow();
    expect(foreignCalls).toBe(0);
  } finally {
    await close(upstream);
    await close(unapproved);
  }
});
