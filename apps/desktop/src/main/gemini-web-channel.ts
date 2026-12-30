// Serialized into the dedicated Gemini tab. Keep page credentials and WebChannel
// metadata in that realm. Only the one approved turn may start a subscription.
export function installGeminiWebChannel(prompt: string, names: string[]) {
  const proto = XMLHttpRequest.prototype;
  const original = { open: proto.open, send: proto.send, setRequestHeader: proto.setRequestHeader };
  const posts = new WeakMap<XMLHttpRequest, { url: URL; headers: Headers }>();
  const state = { started: false, acknowledged: false, error: "" };
  let initial: Promise<void> | undefined;

  // Preserve the page's receive channel. Its forward channel expects the real
  // acknowledgement (including the sequence number) before accepting more data.
  async function forward(xhr: XMLHttpRequest, request: Request) {
    const response = await fetch(request);
    if (!response.ok) throw new Error("Gemini WebChannel HTTP " + response.status);
    const text = await response.text();
    if (!/^\s*\d+\s*\[/.test(text)) throw new Error("Gemini 未返回有效的 WebChannel 确认。");
    let ready = 2;
    Object.defineProperties(xhr, {
      readyState: { configurable: true, get: () => ready },
      status: { configurable: true, value: response.status },
      statusText: { configurable: true, value: response.statusText },
      response: { configurable: true, get: () => (ready < 3 ? "" : text) },
      responseText: { configurable: true, get: () => (ready < 3 ? "" : text) },
      getResponseHeader: { configurable: true, value: (key: string) => response.headers.get(key) },
      getAllResponseHeaders: {
        configurable: true,
        value: () => Array.from(response.headers, ([k, v]) => k + ": " + v).join("\r\n"),
      },
    });
    for (const value of [2, 3, 4]) {
      ready = value;
      xhr.dispatchEvent(new Event("readystatechange"));
    }
    xhr.dispatchEvent(new ProgressEvent("load", { loaded: text.length }));
    xhr.dispatchEvent(new ProgressEvent("loadend", { loaded: text.length }));
  }

  const open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    posts.delete(this);
    const target = new URL(url, location.href);
    if (
      method.toUpperCase() === "POST" &&
      target.origin === "https://geminiweb-pa.clients6.google.com" &&
      target.pathname === "/v1/executeGraphqlStream"
    )
      posts.set(this, { url: target, headers: new Headers() });
    Reflect.apply(original.open, this, [method, url, ...rest]);
  };
  proto.open = open;
  proto.setRequestHeader = function (key, value) {
    original.setRequestHeader.call(this, key, value);
    posts.get(this)?.headers.append(key, value);
  };
  proto.send = function (body) {
    const post = posts.get(this);
    if (!post) return original.send.call(this, body);
    const incompatible = "Gemini 网页提交协议已变化，已停止发送。";
    if (typeof body !== "string") {
      state.error = incompatible;
      return;
    }
    const fields = new URLSearchParams(body);
    const frames = [...fields].filter(([key]) => /^req\d+_/.test(key));
    if (!frames.length && fields.get("count") === "0") return original.send.call(this, body);
    try {
      if (frames.length !== 1 || !frames[0]) throw new Error();
      const [key, value] = frames[0];
      const frame = JSON.parse(value);
      const start = frame.start;
      const setup = frame.sessionRequest?.initialRequest;
      if (!start && !setup && (frame.sessionRequest || frame.cancel)) return original.send.call(this, body);
      if (state.error || state.started) return;
      if (!start && !setup) throw new Error();
      const payload = start ? JSON.parse(start.variablesJson) : setup;
      const json = JSON.stringify(payload);
      // A prewarmed channel may have initialized without the turn. Always
      // verify the final turn, including the uploaded filenames, before sending.
      if (
        start &&
        (!json.includes(JSON.stringify(prompt).slice(1, -1)) ||
          names.some((name) => !json.includes(JSON.stringify(name).slice(1, -1))))
      )
        throw new Error();
      if (start) frame.start.variablesJson = json;
      fields.set(key, JSON.stringify(frame));
      if (!post.headers.has("content-type"))
        post.headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
      const request = new Request(post.url, {
        method: "POST",
        credentials: this.withCredentials ? "include" : "same-origin",
        headers: post.headers,
        body: fields.toString(),
        redirect: "error",
      });
      const fail = (error: unknown) => {
        state.error =
          error instanceof Error && error.message.startsWith("Gemini ")
            ? error.message
            : "Gemini 网页请求中断。";
      };
      if (start) {
        state.started = true;
        void Promise.resolve(initial)
          .then(async () => {
            if (state.error) return;
            await forward(this, request);
            state.acknowledged = true;
          })
          .catch(fail);
      } else {
        if (initial) throw new Error();
        initial = forward(this, request).catch(fail);
      }
    } catch {
      state.error = incompatible;
    }
  };
  return state;
}
