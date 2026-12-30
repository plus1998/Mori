import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import type { CloakAccountCdpLease } from "../src/main/cloakbrowser-runtime";
import { createGeminiFetchSession } from "../src/main/gemini-web-fetch";
import { geminiWebVideo } from "../src/main/gemini-web-video";
import { normalizeVideo } from "../src/main/video-input";

const prompt = '10s "sea"\n清晨'.repeat(30);
const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d6d703431", "hex");
const cid = "12345678abcd1234";

function encodeVarint(n: number): number[] {
  const out: number[] = [];
  while (n >= 128) {
    out.push((n % 128) | 128);
    n = Math.floor(n / 128);
  }
  return [...out, n];
}
function pbBytes(field: number, ...parts: number[][]): number[] {
  const bytes = parts.flat();
  return [...encodeVarint(field * 8 + 2), ...encodeVarint(bytes.length), ...bytes];
}
function pbStr(field: number, text: string): number[] {
  return pbBytes(field, [...new TextEncoder().encode(text)]);
}
function makeStreamFrame(convId: string, text = "", token = ""): string {
  const body = pbBytes(
    4,
    pbBytes(
      4,
      pbBytes(2, pbStr(1, "c_" + convId)),
      ...(text ? [pbBytes(5, pbBytes(2, pbStr(1, text)))] : []),
      ...(token ? [pbStr(26, token)] : []),
    ),
  );
  const full = pbBytes(2, pbBytes(7, pbBytes(1, body)));
  return Buffer.from(full).toString("base64");
}

function mock(
  override: {
    auth?: boolean;
    upload?: string;
    response?: number;
    ackReply?: string;
    host?: string;
    catalog?: boolean;
    capabilities?: number[];
    accountStatus?: number;
    streamFrame?: string;
    noVideo?: boolean;
  } = {},
) {
  const posts: URLSearchParams[] = [];
  const files: string[] = [];
  let now = 1000;
  const rpc = (name: string, payload: unknown) =>
    new Response(")]}'\n100\n" + JSON.stringify([["wrb.fr", name, JSON.stringify(payload)]]));
  const session = runInNewContext(`(${createGeminiFetchSession.toString()})`, {
    window: {
      WIZ_global_data: {
        SNlM0e: "csrf",
        cfb2h: "build",
        FdrFJe: "session",
        TuX5cc: "zh-CN",
        QrtxK: "0",
        qKIAYe: "feeds/test",
        d2zJAe: "public",
        PI9WOb: "token",
      },
      default_BardChatUi: { Hu: () => (override.auth === false ? "" : "browser auth") },
    },
    location: { origin: "https://gemini.google.com" },
    URL,
    URLSearchParams,
    FormData,
    Blob,
    TextEncoder,
    TextDecoder,
    TextDecoderStream,
    atob,
    btoa,
    crypto,
    AbortSignal,
    Date: { now: () => now },
    fetch: async (url: URL | string, init: RequestInit) => {
      const href = typeof url === "string" ? url : url.toString();
      if (href.startsWith("https://content-push.googleapis.com/")) {
        const file = (init.body as FormData).get("file") as File;
        files.push(file.name);
        return new Response(override.upload ?? "/contrib_service/ref" + files.length);
      }
      if (href.includes("/video")) return new Response(mp4);
      const parsed = new URL(href);
      const method = parsed.searchParams.get("rpcids");
      if (method === "otAQ7b") {
        const catalog: unknown[] = [];
        catalog[14] = override.accountStatus ?? 1000;
        catalog[15] = [["0000000000000000", "Helium"]];
        catalog[17] = override.capabilities ?? [185, 246];
        catalog[19] =
          override.catalog === false
            ? []
            : [
                [
                  11,
                  185,
                  null,
                  null,
                  null,
                  null,
                  null,
                  [
                    [17, 185],
                    [16, 185],
                  ],
                ],
                [11, 246, null, null, null, null, null, [[67, 246]]],
              ];
        return rpc(method, catalog);
      }
      if (method === "hNvQHb") {
        if (override.noVideo) return rpc(method, [[]]);
        const slot: unknown[] = [];
        slot[7] = ["thumb", "https://" + (override.host ?? "contribution.usercontent.google.com") + "/video"];
        const block: unknown[] = [];
        block[59] = [[[[slot]]]];
        return rpc(method, [[block]]);
      }
      if (parsed.searchParams.get("RID") === "rpc") {
        const frame = override.streamFrame ?? makeStreamFrame(cid);
        const value = JSON.stringify([
          [1, [frame]],
          [2, ["stop"]],
        ]);
        return new Response(value.length + "\n" + value);
      }
      const body = init.body as URLSearchParams;
      if (body.get("count") === "0") {
        const value = JSON.stringify([[0, ["c", "test-sid", "", 8, 12, 30000]]]);
        return new Response(value.length + "\n" + value, { headers: { "x-http-session-id": "test-gsid" } });
      }
      posts.push(body);
      return new Response(override.ackReply ?? "[0,0,0]", { status: override.response ?? 200 });
    },
  })() as ReturnType<typeof createGeminiFetchSession>;
  return {
    session,
    posts,
    files,
    advance() {
      now += 6000;
    },
  };
}

test("Fetch serializes 5 ordered references and the approved prompt without DOM or XHR", async () => {
  const { session, posts, files, advance } = mock();
  await session.prepare("9:16");
  const names = ["whale", "bud", "clover", "chestnut", "jelly"].map((x) => x + ".png");
  for (const name of names) await session.upload(name, "image/png", "AA==");
  expect(files).toEqual(names);
  await session.connect();
  await expect(session.submit(prompt, 4)).rejects.toThrow("参数");
  await session.submit(prompt, 5);
  await expect(session.submit(prompt, 5)).rejects.toThrow("已使用");
  expect(posts.length).toBe(1);
  const parts = [0, 1].map((i) => Buffer.from(posts[0]!.get("req" + i + "___data__")!, "base64"));
  for (const f of parts) {
    let offset = 0;
    for (const name of names) {
      const pos = f.indexOf(name);
      expect(pos).toBeGreaterThan(offset);
      offset = pos;
    }
  }
  expect(parts[0]!.includes(Buffer.from([10, 2, 17, 67]))).toBeTrue();
  expect(parts[1]!.includes(Buffer.from(prompt))).toBeTrue();
  await Bun.sleep(1);
  expect(await session.status()).toMatchObject({ ack: true, id: cid, ready: false });
  advance();
  expect((await session.status()).ready).toBeTrue();
  expect(await session.read(200)).toBe(mp4.length);
  expect(await session.chunk(0, mp4.length)).toBe(mp4.toString("base64"));
});

test("authentication, catalog, capability and upload errors block submission", async () => {
  const bad = mock({ auth: false });
  await bad.session.prepare("16:9");
  await expect(bad.session.connect()).rejects.toThrow("未登录");
  expect(bad.posts.length).toBe(0);

  const expired = mock({ accountStatus: 1016 });
  await expect(expired.session.prepare("9:16")).rejects.toThrow("失效");

  const noCap = mock({ capabilities: [185] });
  await expect(noCap.session.prepare("9:16")).rejects.toThrow("画幅");

  const blocked = mock({ catalog: false });
  await expect(blocked.session.prepare("9:16")).rejects.toThrow("画幅");

  const image = mock({ upload: "invalid" });
  await image.session.prepare("16:9");
  await expect(image.session.upload("ref.png", "image/png", "AA==")).rejects.toThrow("标识");
  expect(image.posts.length).toBe(0);
});

test("rejected Fetch is never retried, refusal reply surfaces failure, and resume only reads its own media", async () => {
  const { session, posts } = mock({ response: 429 });
  await session.prepare("16:9");
  await session.connect();
  await expect(session.submit(prompt, 0)).rejects.toThrow("429");
  await expect(session.submit(prompt, 0)).rejects.toThrow("已使用");
  expect(posts.length).toBe(1);
  expect(
    Buffer.from(posts[0]!.get("req0___data__")!, "base64").includes(Buffer.from([10, 2, 16, 67])),
  ).toBeTrue();

  const refused = mock({
    ackReply: "7\n[1,0,0]",
    noVideo: true,
    streamFrame: makeStreamFrame(cid, "已达到今日视频生成上限，请明天再试。", "tok"),
  });
  await refused.session.prepare("9:16");
  await refused.session.connect();
  await refused.session.submit(prompt, 0);
  await Bun.sleep(1);
  expect(await refused.session.status()).toMatchObject({ id: cid, ack: true, ready: false, failure: "" });
  refused.advance();
  expect((await refused.session.status()).failure).toBe("");
  refused.advance();
  expect((await refused.session.status()).failure).toContain("上限");

  const resume = mock({ host: "not-google.invalid" });
  resume.session.resume(cid);
  await resume.session.status();
  resume.advance();
  await resume.session.status();
  await expect(resume.session.read(500)).rejects.toThrow("未知");
  expect(resume.posts.length).toBe(0);
});

test("geminiWebVideo runs pure Fetch flow end-to-end and cleans up target", async () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  let closedTarget = "";
  let closedLease = false;
  let recheckCount = 0;
  let recordedTask = "";
  let statusPolls = 0;

  const lease = {
    client: {
      send: async (method: string, params: Record<string, unknown>) => {
        if (method === "Target.createTarget") return { targetId: "t1" };
        if (method === "Target.attachToTarget") return { sessionId: "s1" };
        if (method === "Page.navigate") return {};
        if (method === "Runtime.evaluate") {
          if (params.returnByValue) return { result: { value: "ready" } };
          return { result: { objectId: "obj1" } };
        }
        if (method === "Runtime.callFunctionOn") {
          const fn = (params.arguments as Array<{ value: unknown }>)[0]!.value as string;
          const args = (params.arguments as Array<{ value: unknown }>)[1]!.value as unknown[];
          calls.push({ method: fn, args });
          if (fn === "upload")
            return { result: { value: calls.filter((c) => c.method === "upload").length } };
          if (fn === "status") {
            statusPolls += 1;
            return {
              result: {
                value:
                  statusPolls === 1
                    ? { id: cid, ack: true, error: "", failure: "", ready: false }
                    : { id: cid, ack: true, error: "", failure: "", ready: true },
              },
            };
          }
          if (fn === "read") return { result: { value: mp4.length } };
          if (fn === "chunk") return { result: { value: mp4.toString("base64") } };
          return { result: { value: undefined } };
        }
        if (method === "Target.closeTarget") {
          closedTarget = String(params.targetId);
          return {};
        }
        return {};
      },
    },
    close: async () => {
      closedLease = true;
    },
  } as unknown as CloakAccountCdpLease;

  const web = geminiWebVideo(
    () => "acct",
    async () => lease,
  );
  const input = normalizeVideo(
    { prompt, ratio: "9:16", duration: 10, resolution: "720p" },
    "/tmp",
    "gemini_web",
  );
  const data = await web.run(
    "acct",
    {
      input,
      images: [
        {
          fileName: "whale.png",
          mimeType: "image/png",
          dataBase64: "AA==",
          byteSize: 1,
          filePath: "/whale.png",
          sizeBytes: 1,
        },
        {
          fileName: "jelly.png",
          mimeType: "image/png",
          dataBase64: "AA==",
          byteSize: 1,
          filePath: "/jelly.png",
          sizeBytes: 1,
        },
      ],
      recheck() {
        recheckCount += 1;
      },
    },
    AbortSignal.timeout(15000),
    (taskId) => {
      recordedTask = taskId;
    },
  );

  expect(Buffer.compare(data, mp4)).toBe(0);
  expect(recordedTask).toBe("gw_" + cid);
  expect(recheckCount).toBe(3); // before each of 2 uploads + before submit
  expect(calls.map((c) => c.method)).toEqual([
    "prepare",
    "upload",
    "upload",
    "connect",
    "submit",
    "status",
    "status",
    "read",
    "chunk",
  ]);
  expect(closedTarget).toBe("t1");
  expect(closedLease).toBeTrue();
});
