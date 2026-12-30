// Serialized into the signed-in Gemini origin. Everything used to authenticate
// requests stays inside the account's isolated target.
export function createGeminiFetchSession() {
  const client = window as Window & {
    WIZ_global_data?: Record<string, string>;
    default_BardChatUi?: Record<string, unknown>;
  };
  const cfg = client.WIZ_global_data;
  const services = client.default_BardChatUi;
  if (location.origin !== "https://gemini.google.com" || !cfg?.SNlM0e || !cfg.cfb2h || !services)
    throw Error("Gemini 网页会话未就绪，请检查登录状态。");
  const locale = cfg.TuX5cc || navigator.language;

  const sessionId = crypto.randomUUID().toUpperCase();
  const requestId = crypto.randomUUID().toUpperCase();
  let rid = Math.floor(Math.random() * 80000) + 10000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const b64 = (bytes: number[] | Uint8Array) => {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.slice(i, i + 16384));
    return btoa(binary);
  };
  const decode = (s: string) =>
    Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const varint = (n: number) => {
    const out: number[] = [];
    while (n >= 128) {
      out.push((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    return [...out, n];
  };
  const num = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
  const data = (field: number, ...parts: number[][]) => {
    const bytes = parts.flat();
    return [...varint(field * 8 + 2), ...varint(bytes.length), ...bytes];
  };
  const str = (field: number, value: string) => data(field, [...encoder.encode(value)]);
  const web = "https://geminiweb-pa.clients6.google.com/v1/processSession";
  const channelUrl = (params: Record<string, string>) => {
    const url = new URL(web);
    url.search = new URLSearchParams({
      VER: "8",
      ...params,
      zx: crypto.randomUUID().replaceAll("-", "").slice(0, 12),
      t: "1",
    }).toString();
    return url;
  };
  async function request(url: URL, purpose: string, body?: BodyInit, headers?: Record<string, string>) {
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      body: body ?? null,
      headers: headers ?? {},
      credentials: "include",
      redirect: "error",
      signal: AbortSignal.timeout(75000),
    }).catch(() => {
      throw Error("Gemini " + purpose + "网络请求失败。");
    });
    if (!response.ok) throw Error("Gemini " + purpose + " HTTP " + response.status);
    return response;
  }
  async function rpc(method: string, args: unknown[]) {
    const url = new URL("/_/BardChatUi/data/batchexecute", location.origin);
    url.search = new URLSearchParams({
      rpcids: method,
      "source-path": "/app",
      bl: cfg!.cfb2h!,
      "f.sid": cfg!.FdrFJe!,
      hl: locale,
      rt: "c",
      _reqid: String(++rid),
    }).toString();
    const body = new URLSearchParams({
      "f.req": JSON.stringify([[[method, JSON.stringify(args), null, "generic"]]]),
      at: cfg!.SNlM0e!,
    });
    const res = await request(url, "读取会话", body);
    for (const line of (await res.text()).split("\n")) {
      if (!line.startsWith("[[")) continue;
      const row = JSON.parse(line).find((v: unknown[]) => v[1] === method);
      if (row && typeof row[2] === "string") return JSON.parse(row[2]);
    }
    throw Error("Gemini 未返回有效的会话数据。");
  }
  let model = "";
  let aspect = 0;
  async function prepare(ratio: string) {
    if (ratio !== "16:9" && ratio !== "9:16") throw Error("Gemini 不支持所选画幅。");
    const catalog = await rpc("otAQ7b", []);
    if (typeof catalog?.[14] === "number" && catalog[14] !== 1000) {
      throw Error(
        catalog[14] === 1016 ? "Gemini 账号登录已失效，请重新登录。" : "当前 Gemini 账号状态暂不可用。",
      );
    }
    const choice = catalog?.[15]?.find((row: unknown[]) => row[1] === "Helium");
    if (!choice || !/^[a-f0-9]{16}$/.test(choice[0])) throw Error("当前 Gemini 账号未提供 Helium 模型。");
    const caps = Array.isArray(catalog?.[17]) ? new Set(catalog[17]) : undefined;
    const hasCap = (req: unknown) => typeof req !== "number" || !req || !!caps?.has(req);
    const available = (id: number) =>
      catalog?.[19]?.some(
        (group: unknown[]) =>
          (group[0] === 11 || group[0] === 0) &&
          hasCap(group[1]) &&
          Array.isArray(group[7]) &&
          group[7].some((opt: unknown[]) => opt[0] === id && hasCap(opt[1])),
      );
    if (!available(67) || !available(ratio === "9:16" ? 17 : 16))
      throw Error("Gemini 未提供指定画幅的视频生成选项。");
    model = choice[0];
    aspect = ratio === "9:16" ? 2 : 1;
  }
  let sid = "",
    gsessionid = "";
  async function connect() {
    if (!model || sid) throw Error("Gemini 会话状态无效。");
    const authorize = services!.Hu;
    if (typeof authorize !== "function" || !cfg!.d2zJAe || !cfg!.PI9WOb)
      throw Error("Gemini 网页认证服务不可用。");
    const authorization = authorize([]);
    if (typeof authorization !== "string" || !authorization) throw Error("Gemini 账号未登录。");
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const meta = [
      ...num(1, 1),
      ...str(5, model),
      ...str(7, locale),
      ...num(8, 0),
      ...data(9, [4, 33, 22, 5, 6, 8, 16, 19, 20, 38]),
      ...num(12, 3),
      ...num(15, 1),
      ...num(16, 1),
      ...str(17, sessionId),
      ...data(18, str(1, cfg!.cfb2h!)),
      ...data(
        20,
        data(1, num(1, 2), num(2, 500000000)),
        data(2, num(1, Math.floor(Date.now() / 1000)), num(2, 0)),
        str(3, tz),
      ),
      ...str(28, tz),
    ];
    const headers = [
      "Authorization:" + authorization,
      "X-Goog-AuthUser:" + (cfg!.QrtxK ?? "0"),
      "X-Goog-Api-Key:" + cfg!.d2zJAe,
      "X-Server-Token:" + cfg!.PI9WOb,
      "x-goog-ext-525001261-bin:" + b64(meta),
      "x-goog-ext-73010989-bin:CAA=",
      "x-goog-ext-525005358-bin:" + b64([...str(1, requestId), ...num(2, 1)]),
      "x-goog-ext-73010990-bin:CAAQABgA",
      "X-WebChannel-Content-Type:application/x-protobuf",
      "",
    ].join("\r\n");
    const url = channelUrl({
      RID: String(++rid),
      CVER: "22",
      "X-HTTP-Session-Id": "gsessionid",
      $httpHeaders: headers,
    });
    const resp = await request(url, "初始化", new URLSearchParams({ count: "0" }));
    const batch = (await resp.text()).trim().split("\n")[1];
    gsessionid = resp.headers.get("x-http-session-id") ?? "";
    const hello = batch && JSON.parse(batch)?.[0]?.[1];
    if (!gsessionid || hello?.[0] !== "c" || typeof hello[1] !== "string" || !hello[1])
      throw Error("Gemini 会话初始化未通过。");
    sid = hello[1];
  }
  const files: number[][] = [];
  let submitted = false;
  async function upload(name: string, mime: string, encoded: string) {
    if (
      !model ||
      submitted ||
      files.length >= 5 ||
      !/^image\/(png|jpeg|webp)$/.test(mime) ||
      !name ||
      /[\\/\r\n]/.test(name)
    )
      throw Error("Gemini 参考图无效。");
    if (!cfg!.qKIAYe?.startsWith("feeds/")) throw Error("Gemini 图片上传服务未就绪。");
    const body = new FormData();
    body.append("file", new Blob([decode(encoded)], { type: mime }), name);
    const res = await fetch("https://content-push.googleapis.com/upload", {
      method: "POST",
      headers: { "X-Tenant-Id": "bard-storage", "Push-ID": cfg!.qKIAYe },
      body,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(75000),
    }).catch(() => {
      throw Error("Gemini 上传参考图失败，请检查网络。");
    });
    if (!res.ok) throw Error("Gemini 上传参考图 HTTP " + res.status);
    const ref = (await res.text()).trim();
    if (!/^\/contrib_service\/[\w/-]{1,8192}$/.test(ref)) throw Error("Gemini 未返回有效的参考图标识。");
    files.push([
      ...data(1, str(1, ref), num(2, 1), str(4, mime), str(5, crypto.randomUUID())),
      ...str(2, name),
      ...data(9, num(1, 0)),
    ]);
    return files.length;
  }

  function frames(prompt: string) {
    const context = [...num(1, 1), ...data(3, [4]), ...num(5, 1)];
    const header = data(1, num(1, 1), str(2, model), str(3, locale), str(4, requestId), data(5, context));
    // Feature 11 = video. Companion 7 holds the aspect and format
    // (2 = video, 1 = GIF). Duration is part of the approved web prompt.
    const options = data(10, data(7, data(1, num(4, aspect), num(5, 2)), num(11, 3)));
    const query = data(1, str(1, ""), num(2, 0), ...files.map((f) => data(4, f)), num(7, 0), options);
    const inner = data(
      1,
      query,
      data(2, str(1, locale)),
      str(5, crypto.randomUUID().replaceAll("-", "")),
      data(7, num(1, 1)),
      num(8, 1),
      num(11, 1),
      num(12, 0),
      data(16, data(7, [155, 4])),
      data(18, data(1, num(1, 0))),
      num(19, 0),
      data(23, data(8, context)),
      num(28, 1),
      data(31, [4, 52, 27, 28, 48, 54, 16, 19, 12, 41]),
      data(42, num(1, 1)),
      num(50, 11),
      num(54, 0),
      data(55),
      data(56, data(1, [aspect === 2 ? 17 : 16, 67])),
      str(60, requestId),
      data(62),
      num(68, 0),
      num(69, 2),
      num(80, 1),
      num(81, 1),
      num(92, 1),
      num(97, 0),
      num(99, 1),
    );
    const setup = data(1, header, num(2, 0), data(8, data(5, inner, num(4, 1))));
    const images = files.length ? data(3, ...files.map((f) => data(3, f))) : [];
    const turn = data(2, num(1, 1), data(9, str(1, prompt), images));
    return new URLSearchParams({ count: "2", ofs: "0", req0___data__: b64(setup), req1___data__: b64(turn) });
  }
  let id = "",
    videoUrl = "",
    error = "",
    failure = "",
    replyText = "",
    streamDone = false,
    sequence = 0,
    ack = false;
  function pbFields(bytes: Uint8Array): Array<[number, number, number | Uint8Array]> {
    const out: Array<[number, number, number | Uint8Array]> = [];
    let i = 0;
    const readVarint = () => {
      let val = 0;
      let mul = 1;
      for (let k = 0; k < 10 && i < bytes.length; k++) {
        const b = bytes[i++]!;
        val += (b & 127) * mul;
        if (b < 128) return val;
        mul *= 128;
      }
      return -1;
    };
    while (i < bytes.length) {
      const tag = readVarint();
      if (tag <= 0) break;
      const fn = Math.floor(tag / 8);
      const wt = tag % 8;
      if (wt === 0) {
        const v = readVarint();
        if (v < 0) break;
        out.push([fn, 0, v]);
      } else if (wt === 1) {
        if (i + 8 > bytes.length) break;
        out.push([fn, 1, bytes.subarray(i, i + 8)]);
        i += 8;
      } else if (wt === 2) {
        const len = readVarint();
        if (len < 0 || i + len > bytes.length) break;
        out.push([fn, 2, bytes.subarray(i, i + len)]);
        i += len;
      } else if (wt === 5) {
        if (i + 4 > bytes.length) break;
        out.push([fn, 5, bytes.subarray(i, i + 4)]);
        i += 4;
      } else {
        break;
      }
    }
    return out;
  }
  function parseFrame(bytes: Uint8Array) {
    let cid = "";
    const texts: string[] = [];
    let terminal = false;
    for (const [f2, wt2, b2] of pbFields(bytes)) {
      if (f2 !== 2 || wt2 !== 2 || !(b2 instanceof Uint8Array)) continue;
      for (const [f7, wt7, b7] of pbFields(b2)) {
        if (f7 !== 7 || wt7 !== 2 || !(b7 instanceof Uint8Array)) continue;
        for (const [f71, wt71, b71] of pbFields(b7)) {
          if (f71 !== 1 || wt71 !== 2 || !(b71 instanceof Uint8Array)) continue;
          for (const [fa, wta, ba] of pbFields(b71)) {
            if (fa !== 4 || wta !== 2 || !(ba instanceof Uint8Array)) continue;
            for (const [fb, wtb, bb] of pbFields(ba)) {
              if (fb !== 4 || wtb !== 2 || !(bb instanceof Uint8Array)) continue;
              for (const [fc, wtc, bc] of pbFields(bb)) {
                if (wtc !== 2 || !(bc instanceof Uint8Array)) continue;
                if (fc === 2) {
                  for (const [fi, wti, bi] of pbFields(bc)) {
                    if (fi === 1 && wti === 2 && bi instanceof Uint8Array) {
                      const s = decoder.decode(bi);
                      const m = s.match(/^c_([a-f0-9]{16})$/i);
                      if (m?.[1]) cid = m[1];
                    }
                  }
                } else if (fc === 5) {
                  for (const [fn, wt, val] of pbFields(bc)) {
                    if (fn === 2 && wt === 2 && val instanceof Uint8Array) {
                      for (const [sf, swt, sval] of pbFields(val)) {
                        if (sf === 1 && swt === 2 && sval instanceof Uint8Array)
                          texts.push(decoder.decode(sval));
                      }
                    }
                  }
                } else if (fc === 26 && bc.length) {
                  terminal = true;
                }
              }
            }
          }
        }
      }
    }
    return { cid, text: texts.join("").trim(), terminal };
  }
  const failurePattern =
    /无法|不能|未能|上限|额度|失败|出错|超出|限制|無法|失敗|錯誤|can't|cannot|unable|failed|limit|error|try again|couldn't|policy|guideline/i;
  const pendingPattern = /正在生成|正在制作|正在为你|generating|creating your video|working on/i;
  function videoCandidate(value: unknown, depth = 0): string {
    if (!value || typeof value !== "object" || depth > 32) return "";
    const block = Array.isArray(value) ? value[59] : (value as Record<string, unknown>)["60"];
    const url = block?.[0]?.[0]?.[0]?.[0]?.[7]?.[1];
    if (typeof url === "string" && url.startsWith("https://")) return url;
    for (const item of Object.values(value)) {
      const found = videoCandidate(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  function accept(payload: unknown) {
    if (!Array.isArray(payload)) {
      if (
        payload &&
        typeof payload === "object" &&
        "__sm__" in payload &&
        JSON.stringify(payload.__sm__).includes('"error"')
      )
        error = "Gemini 拒绝了视频生成请求。";
      return;
    }
    const part = payload[0];
    if (typeof part !== "string" || part.length < 10) return;
    const raw = decode(part);
    const parsed = parseFrame(raw);
    const cid = parsed.cid || decoder.decode(raw).match(/\x0a\x12c_([a-f0-9]{16})/i)?.[1] || "";
    if (cid) {
      if (id && id !== cid) throw Error("Gemini 会话已变更。");
      id = cid;
    }
    if (parsed.text) replyText = parsed.text;
    if (parsed.terminal) streamDone = true;
  }
  async function receive() {
    while (!error && !videoUrl && !failure && !streamDone) {
      const url = channelUrl({
        gsessionid,
        SID: sid,
        RID: "rpc",
        AID: String(sequence),
        CI: "0",
        TYPE: "xmlhttp",
      });
      const res = await request(url, "接收进度");
      if (!res.body) throw Error("Gemini 未返回进度。");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buf += chunk.value;
          if (buf.length > 32 * 1024 * 1024) throw Error("Gemini 进度数据过大。");
          for (;;) {
            const line = buf.match(/^\s*(\d+)\n/);
            if (!line) break;
            const end = line[0].length + Number(line[1]);
            if (buf.length < end) break;
            const batch = JSON.parse(buf.slice(line[0].length, end));
            buf = buf.slice(end);
            for (const [seq, payload] of batch) {
              if (!Number.isSafeInteger(seq) || seq <= sequence) continue;
              sequence = seq;
              if (payload?.[0] === "close" || payload?.[0] === "stop") {
                streamDone = true;
                return;
              }
              accept(payload);
              if (payload && typeof payload === "object" && !Array.isArray(payload) && "__sm__" in payload) {
                streamDone = true;
                return;
              }
              if (error || streamDone) return;
            }
          }
          if (videoUrl || failure) return;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (!sequence) throw Error("Gemini 进度连接已结束。");
    }
  }
  async function submit(prompt: string, count: number) {
    if (submitted || !sid || !prompt.trim() || !aspect || files.length !== count)
      throw Error("Gemini 请求已使用或参数不完整。");
    const body = frames(prompt);
    submitted = true;
    const response = await request(
      channelUrl({ gsessionid, SID: sid, RID: String(++rid), AID: "0" }),
      "生成视频",
      body,
    );
    const replyRaw = (await response.text()).trim();
    const replyLine = replyRaw
      .replace(/^\)\]\}'\s*/, "")
      .replace(/^\d+\s*\n/, "")
      .trim();
    let ackBody: unknown;
    try {
      ackBody = JSON.parse(replyLine);
    } catch {
      ackBody = undefined;
    }
    if (!Array.isArray(ackBody) || (ackBody[0] !== 0 && ackBody[0] !== 1)) throw Error("Gemini 未确认提交。");
    ack = true;
    void receive().catch((e) => {
      if (!id)
        error = e instanceof Error && e.message.startsWith("Gemini ") ? e.message : "Gemini 进度连接中断。";
    });
  }
  let checked = 0;
  let postDoneChecks = 0;
  async function status() {
    if (id && !checked && ack) {
      checked = Date.now();
      return { id, ack, error, failure, ready: false };
    }
    if (id && !videoUrl && !error && !failure && Date.now() - checked > 4500) {
      checked = Date.now();
      const history = await rpc("hNvQHb", ["c_" + id, 10, null, 1, [1], [4], null, 1]);
      videoUrl = videoCandidate(history);
      if (!videoUrl && streamDone) {
        postDoneChecks += 1;
        if (
          postDoneChecks >= 2 &&
          replyText &&
          failurePattern.test(replyText) &&
          !pendingPattern.test(replyText)
        ) {
          failure = replyText.replace(/https?:\/\/\S+/gi, "[link]").slice(0, 300);
        }
      }
    }
    return { id, ack, error, failure, ready: !!videoUrl };
  }
  function resume(value: string) {
    if (submitted || !/^([a-z0-9_-]{6,150})$/i.test(value)) throw Error("Gemini 会话无效。");
    submitted = true;
    id = value;
  }
  let file: Blob | undefined;
  return {
    prepare,
    upload,
    connect,
    submit,
    status,
    resume,
    async read(maxBytes: number) {
      if (!videoUrl) throw Error("Gemini 尚未返回视频。");
      const url = new URL(videoUrl);
      if (
        !(
          url.protocol === "https:" &&
          /(^|\.)(usercontent\.google\.com|googleusercontent\.com|googlevideo\.com)$/.test(url.hostname)
        )
      )
        throw new Error("Gemini 返回了未知的视频来源。");
      const result = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(90000) });
      if (!result.ok || !result.body) throw new Error("Gemini 视频读取失败，HTTP " + result.status);
      const chunks: BlobPart[] = [];
      let size = 0;
      const reader = result.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error("Gemini 视频超过大小限制。");
        }
        chunks.push(value);
      }
      file = new Blob(chunks);
      return size;
    },
    async chunk(offset: number, length: number) {
      if (!file) throw new Error("没有可取回的视频。");
      const bytes = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 32768)
        binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(binary);
    },
  };
}
