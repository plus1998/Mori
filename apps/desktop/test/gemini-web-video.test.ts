import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import { runInNewContext } from "node:vm";
import type { CloakAccountCdpLease } from "../src/main/cloakbrowser-runtime";
import { installGeminiWebChannel } from "../src/main/gemini-web-channel";
import { createGeminiVideoPage } from "../src/main/gemini-web-page";
import { geminiWebVideo } from "../src/main/gemini-web-video";
import { normalizeVideo } from "../src/main/video-input";

const prompt = '10s "sea"\n清晨';
const frame = { start: { variablesJson: JSON.stringify({ prompt, files: ["海.jpg"] }) } };
const initial = { sessionRequest: { initialRequest: { prompt } } };

function channel(status = 200) {
  const posts: Request[] = [];
  const original: string[] = [];
  class Xhr extends EventTarget {
    withCredentials = true;
    open(_method: string, _url: string) {}
    send(body: string) {
      original.push(body);
    }
    setRequestHeader(_key: string, _value: string) {}
  }
  // Run the serialized page function without any module globals, just as CDP does.
  const install = runInNewContext("(" + installGeminiWebChannel.toString() + ")", {
    XMLHttpRequest: Xhr,
    location: { href: "https://gemini.google.com/app" },
    URL,
    URLSearchParams,
    Headers,
    Request,
    Event,
    ProgressEvent: Event,
    fetch: async (r: Request) => {
      posts.push(r);
      return new Response("7\n[1,2,3]", { status });
    },
  });
  const state = install(prompt, ["海.jpg"]);
  const send = (data: unknown) => {
    const x = new Xhr();
    x.open("POST", "https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream");
    x.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
    const body = new URLSearchParams({ count: "1", ofs: "2", req0___data__: JSON.stringify(data) });
    x.send(body.toString());
    return x;
  };
  return { state, send, posts, original };
}

test("WebChannel sends the setup before exactly one matching start via Fetch and passes through cleanup", async () => {
  const { state, send, posts, original } = channel();
  send(initial);
  const start = send(frame);
  send(frame);
  await Bun.sleep(0);
  expect(state).toEqual({ started: true, acknowledged: true, error: "" });
  expect(posts.length).toBe(2);
  expect(posts[0]?.credentials).toBe("include");
  const payloads = await Promise.all(
    posts.map(async (r) => JSON.parse(new URLSearchParams(await r.text()).get("req0___data__")!)),
  );
  expect(payloads).toEqual([initial, frame]);
  expect(start).toMatchObject({ readyState: 4, status: 200, responseText: "7\n[1,2,3]" });
  send({ sessionRequest: { disconnect: {} } });
  expect(original).toHaveLength(1);
});

test("WebChannel fails closed on malformed or stale input, and a rejected setup never sends the turn", async () => {
  for (const payload of [
    { start: { variablesJson: "{}" } },
    { unexpected: true },
    { start: { variablesJson: JSON.stringify({ prompt }) } },
  ]) {
    const { state, send, posts, original } = channel();
    send(payload);
    expect(state.error).toContain("协议");
    expect([...original, ...posts]).toHaveLength(0);
  }
  const { state, send, posts } = channel(403);
  send(initial);
  send(frame);
  await Bun.sleep(0);
  expect(state.error).toContain("403");
  expect(state.acknowledged).toBe(false);
  expect(posts).toHaveLength(1);
});

const mp4 = Buffer.from("000000186674797069736f6d0000020069736f6d6d703431", "hex");
const signal = new AbortController().signal;
function fixture(failure = false) {
  const log: string[] = [];
  const files: string[] = [];
  const client = {
    async send(method: string, params: Record<string, any>) {
      log.push(method);
      switch (method) {
        case "Target.createTarget":
          return { targetId: "background" };
        case "Target.attachToTarget":
          return { sessionId: "page" };
        case "Target.closeTarget":
          expect(params.targetId).toBe("background");
          return {};
        case "Page.navigate":
          log.push(params.url);
          return {};
        case "Runtime.evaluate":
          return { result: params.returnByValue ? { value: "signed-in" } : { objectId: "page-script" } };
        case "DOM.getDocument":
          return { root: { nodeId: 1 } };
        case "DOM.querySelector":
          return { nodeId: 2 };
        case "DOM.setFileInputFiles":
          files.push(...params.files);
          expect(await fs.readFile(files[0]!, "utf8")).toBe("snapshot");
          return {};
        case "Input.insertText":
          return {};
        case "Runtime.callFunctionOn": {
          const key = params.arguments[0].value;
          log.push(key);
          if (key === "status") return { result: { value: { id: "12345678", ack: true, ready: true } } };
          if (key === "read" && failure) throw new Error("connection lost");
          if (key === "read") return { result: { value: mp4.length } };
          if (key === "chunk") return { result: { value: mp4.toString("base64") } };
          return { result: {} };
        }
        default:
          throw new Error("Unexpected " + method);
      }
    },
  };
  const web = geminiWebVideo(
    (id) => id,
    async () => ({
      client: client as unknown as CloakAccountCdpLease["client"],
      isHeaded: true,
      async close() {
        log.push("release");
      },
    }),
  );
  return { web, files, log };
}

test("CDP persists the conversation before reading MP4 and releases the lease and temporary images on error", async () => {
  const { web, files, log } = fixture(true);
  const input = normalizeVideo({ prompt, input_images: ["/example/ref.jpg"] }, "/", "gemini_web");
  await expect(
    web.run(
      "one",
      {
        input,
        images: [
          {
            fileName: "ref.jpg",
            path: "/example/ref.jpg",
            mimeType: "image/jpeg",
            dataBase64: Buffer.from("snapshot").toString("base64"),
            bytes: 8,
            width: 1,
            height: 1,
          },
        ],
        recheck() {
          log.push("recheck");
        },
      },
      signal,
      (id) => log.push(id),
    ),
  ).rejects.toThrow("connection lost");
  expect(log.filter((x) => !x.includes("."))).toEqual([
    "prepare",
    "recheck",
    "focus",
    "recheck",
    "submit",
    "status",
    "gw_12345678",
    "read",
    "release",
  ]);
  expect(log.slice(-2)).toEqual(["Target.closeTarget", "release"]);
  expect(await Bun.file(files[0]!).exists()).toBe(false);
});

test("resuming a web task opens just the original conversation and downloads without a new turn", async () => {
  const { web, log } = fixture();
  const data = await web.run("one", { taskId: "gw_12345678" }, signal, () => {
    throw new Error("new task");
  });
  expect(data).toEqual(mp4);
  expect(log).toContain("https://gemini.google.com/app/12345678");
  expect(log).not.toContain("submit");
  await expect(web.run("one", { taskId: "gw_../app" }, signal, () => {})).rejects.toThrow("无效");
});

test("compact Gemini selects the composer's icon-only menu, video tool and portrait format", async () => {
  const clicks: string[] = [];
  const control = (innerText: string, name = innerText) => ({
    innerText,
    matches: () => false,
    getClientRects: () => [1],
    getAttribute: () => null,
    closest: () => null,
    click: () => clicks.push(name),
  });
  const plus = control("plus");
  const editor = {
    parentElement: { querySelectorAll: () => [plus] },
    __reactFiberFake: { memoizedProps: { uploadsPending: false, onSend() {} } },
  };
  const pair: ReturnType<typeof control>[] = [];
  const ratio = {
    ...control("crop_16_9"),
    parentElement: { parentElement: { querySelectorAll: () => pair } },
  };
  pair.push(ratio, control("drive_video"));
  const portrait = control("crop_9_16");
  const page = runInNewContext(`(${createGeminiVideoPage.toString()})`, {
    location: { origin: "https://gemini.google.com", pathname: "/app" },
    document: {
      querySelector: () => editor,
      querySelectorAll(selector: string) {
        if (selector.includes("menuitemcheckbox")) return [control("movie", "select video")];
        if (selector.includes("menuitemradio")) return [portrait];
        if (clicks.includes("crop_9_16")) ratio.innerText = "crop_9_16";
        return [
          control("plus", "sidebar"),
          plus,
          ...(clicks.includes("select video") ? [control("movie"), ratio] : []),
        ];
      },
    },
  })(() => {
    throw new Error("prepare must not submit");
  });
  await page.prepare("9:16");
  expect(clicks).toEqual(["plus", "select video", "crop_16_9", "crop_9_16"]);
});

test("a missing input menu after sign-in is not reported as a login failure", async () => {
  let now = 0;
  const editor = { parentElement: { tagName: "FORM", querySelectorAll: () => [] } };
  const page = runInNewContext(`(${createGeminiVideoPage.toString()})`, {
    location: { origin: "https://gemini.google.com", pathname: "/app" },
    document: { querySelector: () => editor, querySelectorAll: () => [] },
    Date: { now: () => now },
    setTimeout(resolve: () => void) {
      now += 60_000;
      resolve();
    },
  })(() => ({}));
  await expect(page.prepare("9:16")).rejects.toThrow("已登录，但未找到输入框旁的工具菜单");
});

test("the page verifies the active composer, attachment order and ratio before invoking a single turn", async () => {
  const sent: string[] = [];
  const editor = {
    innerText: prompt,
    __reactFiberFake: {
      memoizedProps: {
        uploadsPending: false,
        hasAttachments: true,
        onSend(text: string) {
          sent.push(text);
          return true;
        },
      },
    },
  };
  const buttons = [
    "移除“1.png”",
    "移除“2.png”",
    "取消选择“生成视频”",
    "宽高比，纵向 (9:16)",
    "格式，视频",
  ].map((ariaLabel) => ({ ariaLabel }));
  const page = runInNewContext("(" + createGeminiVideoPage.toString() + ")", {
    location: { origin: "https://gemini.google.com", pathname: "/app" },
    document: { querySelector: () => editor, querySelectorAll: () => buttons },
  })(() => ({}));
  await expect(page.submit(prompt, "16:9", ["1.png", "2.png"])).rejects.toThrow("核对");
  await expect(page.submit(prompt, "9:16", ["2.png", "1.png"])).rejects.toThrow("核对");
  await expect(page.submit("wrong", "9:16", ["1.png", "2.png"])).rejects.toThrow("核对");
  await page.submit(prompt, "9:16", ["1.png", "2.png"]);
  await expect(page.submit(prompt, "9:16", ["1.png", "2.png"])).rejects.toThrow("核对");
  expect(sent).toEqual([prompt]);
});

test("the page only reads the generated media from a known origin, enforces the byte limit and streams chunks", async () => {
  const video = { currentSrc: "https://example.invalid/other.mp4" };
  let calls = 0;
  const page = runInNewContext("(" + createGeminiVideoPage.toString() + ")", {
    document: { querySelector: () => ({ querySelector: () => video }) },
    fetch: async () => {
      calls++;
      return new Response(mp4);
    },
    URL,
    Blob,
    btoa,
    AbortSignal,
  })(() => {});
  await expect(page.read(1000)).rejects.toThrow("来源");
  expect(calls).toBe(0);
  video.currentSrc = "https://contribution.usercontent.google.com/video";
  await expect(page.read(2)).rejects.toThrow("大小限制");
  expect(await page.read(1000)).toBe(mp4.length);
  expect(Buffer.from(await page.chunk(1, 7), "base64")).toEqual(mp4.subarray(1, 8));
});
