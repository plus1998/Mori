# 内置浏览器与元素级引用设计

[English](browser-reference.en.md) · [返回 README](../README.md)

Mori 内置浏览器不是简单地在侧栏塞一个 WebView，而是面向 Agent 调试与协作设计的**线程隔离浏览器能力**，支持受控的 DOM/CSS/JS/网络检查、页面与元素级不可变引用、以及过期校验。

## 1. 线程隔离与登录态边界

- **标签页隔离**：每个会话线程拥有独立的打开页面（通过 `mori_agent_browser` 的 `tab_list` / `tab_new` 获取稳定 `tabId`），看不到其他会话打开的标签页。
- **工作区共享登录态**：同一工作区内的会话共享 Cookies、`localStorage` 与 `IndexedDB`，登录一次即可在多会话复用。
- **自动绑定会话**：宿主自动绑定短会话标识，禁止模型自定义 `session` 参数，避免出现双 daemon 或标签页列表错位。
- **显式操作目标**：所有页面工具必须显式传入 `tabId`；仅在需要给用户展示页面时才调用 `tab_switch`，后台操作不抢用户当前视图。

## 2. 核心交互与 DevTools 检查

- **无障碍快照 + ref 操作**：通过 `agent_browser_snapshot` 获取交互元素引用（`@e1`、`@e2` …），再用 ref 执行点击与输入；导航、提交或重渲染后必须重新 snapshot，避免复用过期 ref。
- **JS 与样式检查**：`agent_browser_eval({ tabId, script })` 读取 live DOM、`getComputedStyle`、内联 SVG、图片 `currentSrc` 与运行时状态。
- **页面级 CDP（无页面 CORS 限制）**：`agent_browser_cdp({ tabId, method, params? })` 直连目标页面的 DevTools 通道（仅限该页面作用域，不支持跨 target 切换）：
  - `DOM.getDocument` / `DOMSnapshot.captureSnapshot`：读取 DOM 与 Shadow DOM；
  - `CSS.getComputedStyleForNode` / `CSS.getStyleSheetText`：读取计算样式与样式表正文；
  - `Page.getResourceTree` / `Page.getResourceContent`：读取已加载的 JS / CSS / SVG / 图片 / 字体内容，不受页面 CORS 限制；
  - `Debugger.enable` + `captureEvents: ["Debugger.scriptParsed"]` / `Debugger.getScriptSource`：读取页面脚本；
  - `Network.enable` + `Page.reload` + `Network.getResponseBody`：采集指定窗口内的网络响应体；
  - 大响应自动或通过 `output: "file"` 落盘为临时 JSON，`droppedEvents` 显式报告事件溢出。
  - 通过 `Target.setAutoAttach` 可附着到当前页面的同源/跨源 iframe 或 dedicated worker（无法附着其他页面的 target）。

## 3. 跨会话页面引用与不可变元素选区

实现入口：`apps/desktop/src/main/composer-reference-service.ts`、`apps/desktop/src/main/context-reference-mcp-gateway.ts`

- **页面引用（`browserId`）**：通过 `mori_context.browser_reference` 直接操作用户显式引用的既有页面（支持 `snapshot`、`screenshot`、`eval`、`cdp`），即使当前会话未开启浏览器集成，也不必重新打开 URL 或替换成新页面。
- **元素/文本选区引用（`selectionId`）**：用户在网页中选中的文本或元素会被保存为不可变快照；`read_browser_selection` 可在标签页关闭后仍读取快照与截图。
- **每次操作前强校验（Stale Fail-Closed）**：带上 `selectionId` 调用 `browser_reference` 时，Mori 会在每次动作前重新校验原文档和原元素是否仍然匹配；一旦校验失败，**直接报告引用过期（stale）并要求用户重新选择**，绝不瞎猜其他元素或偷偷重开 URL。

## 4. 下载与响应式视口

- **受审下载**：浏览器下载暂存在每个标签页的私有临时目录，无系统保存弹窗。通过 `agent_browser_files_list` 等待 `completed`，再用 `agent_browser_files_get` 请求受审访问；标签页关闭后临时文件会被清理。
- **视口仿真**：Agent 新建页面默认固定 `1366 × 768` CSS 像素，侧栏缩放只改变预览显示而不改页面视口；支持预设设备（iPhone、Pixel、Galaxy、iPad、Surface、Nest Hub Max 等）与自定义宽高、DPR、mobile/touch。

## 5. 失败诚实透传

当 CDP 或浏览器能力不可用、鉴权绑定失败或资源不在缓存时，工具直接返回原始错误；不会静默改调外部 CLI 或单独启动 Chrome 假装成功。
