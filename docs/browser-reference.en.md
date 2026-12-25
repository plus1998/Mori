# Built-In Browser & Verified Element References

[简体中文](browser-reference.md) · [Back to README](../README.en.md)

Mori's built-in browser is not just an embedded WebView. It is a **thread-isolated browser surface** built for agent debugging and collaboration—with scoped DevTools inspection, immutable page/element references, and fail-closed stale checks.

## 1. Thread isolation & login state

- **Per-thread tabs**: Each conversation owns its own open tabs (discovered via `tab_list` / `tab_new` on `mori_agent_browser`). Tabs from other chats are invisible.
- **Workspace-shared auth**: Cookies, `localStorage`, and `IndexedDB` are shared across conversations in the same workspace so you only sign in once.
- **Automatic session binding**: Mori binds a short per-thread session automatically; custom `session` arguments are disallowed to prevent split daemons and mismatched tab lists.
- **Explicit `tabId`**: Every page tool requires an explicit `tabId`. `tab_switch` is only for showing a tab to the user—background operations do not steal focus.

## 2. Core loop & scoped DevTools

- **Snapshots + refs**: Take an accessibility snapshot (`agent_browser_snapshot`) and act on refs (`@e1`, `@e2`, …). Re-snapshot after navigation, form submission, or dynamic re-renders.
- **Live JS & style inspection**: `agent_browser_eval({ tabId, script })` inspects live DOM, `getComputedStyle`, inline SVG, `currentSrc`, and JS state.
- **Page-scoped CDP (no page CORS restrictions)**: `agent_browser_cdp({ tabId, method, params? })` talks directly to the guest page's DevTools connection (browser-wide commands and target switching are blocked):
  - `DOM.getDocument` / `DOMSnapshot.captureSnapshot`: inspect DOM and Shadow DOM;
  - `CSS.getComputedStyleForNode` / `CSS.getStyleSheetText`: inspect matched/computed rules and stylesheet text;
  - `Page.getResourceTree` / `Page.getResourceContent`: read loaded JS, CSS, SVG, image, and font bytes without page CORS restrictions;
  - `Debugger.enable` + `captureEvents: ["Debugger.scriptParsed"]` / `Debugger.getScriptSource`: inspect delivered scripts;
  - `Network.enable` + `Page.reload` + `Network.getResponseBody`: capture network response bodies inside an explicit wait window;
  - Large outputs save to temporary JSON via `output: "file"`, and `droppedEvents` explicitly reports event overflows.
  - `Target.setAutoAttach` attaches to descendant iframes and dedicated workers belonging to the same guest page only.

## 3. Cross-thread page references & immutable selections

Sources: `apps/desktop/src/main/composer-reference-service.ts`, `apps/desktop/src/main/context-reference-mcp-gateway.ts`

- **Page references (`browserId`)**: `mori_context.browser_reference` operates directly on a user-referenced existing page (`snapshot`, `screenshot`, `eval`, `cdp`)—even when the current thread has no browser integration enabled—without reopening URLs or substituting another tab.
- **Immutable element/text selections (`selectionId`)**: User-selected text or DOM elements are stored as immutable snapshots. `read_browser_selection` can still retrieve the snapshot and screenshot even after the tab has closed.
- **Fail-closed stale validation**: Before every `browser_reference` action carrying a `selectionId`, Mori verifies the original document and element. If validation fails, it reports the stale reference and asks the user to select again instead of guessing another element or reopening the URL.

## 4. Downloads & responsive viewports

- **Reviewed downloads**: Downloads are captured into a private per-tab temporary folder with no native save dialog. Poll `agent_browser_files_list` until `completed`, then request reviewed access via `agent_browser_files_get`. Temporary files are deleted when the tab closes.
- **Viewport emulation**: Agent-created tabs default to `1366 × 768` CSS pixels. Resizing the sidebar only scales the preview—not the viewport. Named device presets (iPhone, Pixel, Galaxy, iPad, Surface, Nest Hub Max, etc.) and custom CSS sizes / DPR / mobile / touch flags are supported per tab.

## 5. Honest errors

CDP errors, missing cached resources, and auth-binding failures are returned directly—Mori does not silently fall back to an external CLI or launch a separate Chrome instance.
