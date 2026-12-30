import type { installGeminiWebChannel } from "./gemini-web-channel";

// Runs in an isolated target of the selected account. No page state, signed
// resource URLs or Google headers are returned to the desktop or the agent.
export function createGeminiVideoPage(install: typeof installGeminiWebChannel) {
  const buttons = () => Array.from(document.querySelectorAll("button"));
  const label = (b: HTMLElement | undefined) => b?.ariaLabel || b?.innerText || "";
  const find = (pattern: RegExp) => buttons().find((b) => pattern.test(label(b)));
  const input = () =>
    document.querySelector<HTMLElement>(
      "[contenteditable=true][role=textbox], [contenteditable=true][aria-label]",
    );
  const ratioButton = () => find(/宽高比|寬高比|長寬比|aspect ratio/i);
  const formatButton = () => find(/^(格式|Format)/i);
  const menu = (pattern: RegExp, role = "menuitemradio") =>
    Array.from(document.querySelectorAll<HTMLElement>("[role=" + role + "]")).find((e) =>
      pattern.test(label(e)),
    );
  const video = /创作视频|生成视频|製作影片|生成影片|建立影片|create (?:a )?video|generate (?:a )?video/i;
  const isVideo = () => !!find(/取消选择.*生成视频|取消選取.*影片|(?:deselect|remove|unselect).*(?:video)/i);
  const format = /视频|影片|video/i;
  const wait = async <T>(fn: () => T, issue: string, seconds = 12) => {
    const until = Date.now() + seconds * 1000;
    do {
      const value = fn();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < until);
    throw new Error(issue);
  };
  type Composer = { hasAttachments: boolean; uploadsPending: boolean; onSend: (text: string) => unknown };
  function composer(): Composer | undefined {
    const editor = input();
    if (!editor) return;
    const key = Object.keys(editor).find((k) => k.startsWith("__reactFiber"));
    if (!key) return;
    type Fiber = { return?: Fiber; memoizedProps?: Partial<Composer> };
    let fiber: Fiber | undefined = Reflect.get(editor, key);
    while (fiber) {
      const props = fiber.memoizedProps;
      if (typeof props?.onSend === "function" && "uploadsPending" in props) return props as Composer;
      fiber = fiber.return;
    }
  }
  const attachments = (names: string[]) => {
    const p = composer();
    const removed = buttons()
      .map(label)
      .filter(
        (s) =>
          /^(移除|删除|刪除|remove )/i.test(s) &&
          !/取消选择|(?:deselect|remove) (?:create |generate )?video/i.test(s) &&
          (names.some((name) => s.includes(name)) || /\.(?:jpe?g|png|webp)/i.test(s)),
      );
    return (
      p &&
      !p.uploadsPending &&
      !!p.hasAttachments === !!names.length &&
      removed.length === names.length &&
      names.every((name, i) => removed[i]?.includes(name))
    );
  };
  const checkRatio = (ratio: string) => label(ratioButton()).includes(ratio);
  const checkFormat = () => format.test(formatButton()?.ariaLabel || "");
  const checkPage = () => {
    if (location.origin !== "https://gemini.google.com" || !/^\/(?:u\/\d+\/)?app\/?$/.test(location.pathname))
      throw new Error("请先登录 Gemini 网页，并从空白会话开始。");
  };
  let channel: ReturnType<typeof install> | undefined;
  const response = () =>
    document.querySelector<HTMLElement>('[data-test-id="model-response"],model-response');
  const media = () => response()?.querySelector("video");
  let file: Blob | undefined;
  return {
    async prepare(ratio: string) {
      checkPage();
      if (!isVideo()) {
        const tools = await wait(
          () => find(/选择工具|選擇工具|tools and upload|add files and tools|^tools$/i),
          "未找到 Gemini 工具菜单，请检查网页登录状态和语言。",
          25,
        );
        tools.click();
        (
          await wait(
            () => menu(video, "menuitemcheckbox"),
            "此 Gemini 账号未显示创作视频入口，请检查订阅资格。",
          )
        ).click();
      }
      const aspect = await wait(ratioButton, "Gemini 未显示画幅选项。");
      if (!label(aspect).includes(ratio)) {
        aspect.click();
        (await wait(() => menu(new RegExp(ratio)), "Gemini 不支持所选画幅。")).click();
        await wait(() => checkRatio(ratio), "Gemini 未应用所选画幅。");
      }
      if (!checkFormat()) {
        (await wait(formatButton, "未找到 Gemini 视频格式。")).click();
        (await wait(() => menu(format), "未找到 Gemini 视频选项。")).click();
      }
      await wait(
        () => isVideo() && checkFormat() && checkRatio(ratio) && composer(),
        "Gemini 网页视频控件已变化，请检查设置。",
      );
    },
    async focus(names: string[]) {
      checkPage();
      await wait(() => attachments(names), "Gemini 参考图上传未完成或顺序不符，请检查网页。", 60);
      const editor = input();
      if (!editor || editor.innerText.trim()) throw new Error("Gemini 输入框已有草稿，未覆盖。");
      editor.focus();
      if (editor !== document.activeElement) throw new Error("无法聚焦 Gemini 输入框。");
    },
    async submit(prompt: string, ratio: string, names: string[]) {
      checkPage();
      const p = composer();
      const text = input()?.innerText;
      if (
        channel ||
        !p ||
        !text ||
        text.replace(/\s/g, "") !== prompt.replace(/\s/g, "") ||
        !isVideo() ||
        !checkRatio(ratio) ||
        !checkFormat() ||
        !attachments(names)
      )
        throw new Error("Gemini 提示词、附件或视频参数核对失败。");
      // Browser editors can add blank lines in innerText. Keep the approved
      // prompt as the source of truth for both the composer and transport.
      channel = install(prompt, names);
      if (p.onSend(prompt) === false) throw new Error("Gemini 网页未接受生成请求。");
    },
    status() {
      const match = location.pathname.match(/^\/(?:u\/\d+\/)?app\/([a-z0-9_-]{6,150})\/?$/i);
      const message =
        response()?.innerText?.trim() ||
        document.querySelector<HTMLElement>("[role=alert]")?.innerText?.trim() ||
        "";
      const busy = !!find(/停止回答|停止回覆|stop response|stop generating/i);
      const failed =
        !media() &&
        !busy &&
        /无法|不能|未能|上限|额度|失败|出错|超出|限制|無法|失敗|錯誤|can.t|cannot|unable|failed|limit|error|try again|couldn.t/i.test(
          message,
        );
      return {
        id: match?.[1],
        ack: channel?.acknowledged,
        error: channel?.error,
        ready: !!media()?.currentSrc,
        failure: failed ? message.replace(/https?:\/\/\S+/gi, "[link]").slice(0, 300) : "",
      };
    },
    async read(maxBytes: number) {
      const video = media();
      if (!video?.currentSrc) throw new Error("Gemini 尚未返回视频。");
      const url = new URL(video.currentSrc);
      if (
        !(
          url.protocol === "https:" &&
          /(^|\.)(usercontent\.google\.com|googleusercontent\.com|googlevideo\.com)$/.test(url.hostname)
        ) &&
        !(url.protocol === "blob:" && url.origin === location.origin)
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
