import { app, BrowserWindow, nativeImage, screen, type NativeImage, type WebContents } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveCuaDriverBinary } from "./cua-driver-resolve";

interface CachedCuaDragAsset {
  appBundlePath: string;
  dragIcon: NativeImage;
  iconDataUrl: string;
}

let cachedAsset: CachedCuaDragAsset | undefined;
let helperWindow: BrowserWindow | undefined;
let helperHtmlPath: string | undefined;

const FALLBACK_ICON_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
  `<rect width="64" height="64" rx="14" fill="#18181b"/>` +
  `<circle cx="32" cy="32" r="16" fill="none" stroke="#ffffff" stroke-width="4"/>` +
  `<circle cx="32" cy="32" r="5" fill="#ffffff"/>` +
  `</svg>`;

function fallbackDragIcon(): NativeImage {
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(FALLBACK_ICON_SVG, "utf8").toString("base64")}`,
  );
}

export async function primeCuaDragAsset(explicitAppBundlePath?: string): Promise<CachedCuaDragAsset | undefined> {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const appBundlePath =
    explicitAppBundlePath?.trim() || resolveCuaDriverBinary().appBundlePath;
  if (!appBundlePath || !fs.existsSync(appBundlePath)) {
    cachedAsset = undefined;
    return undefined;
  }
  if (cachedAsset?.appBundlePath === appBundlePath && !cachedAsset.dragIcon.isEmpty()) {
    return cachedAsset;
  }

  let icon: NativeImage | undefined;
  try {
    const fileIcon = await app.getFileIcon(appBundlePath, { size: "large" });
    if (!fileIcon.isEmpty()) {
      icon = fileIcon;
    }
  } catch {
    // try bundle icns next
  }
  if (!icon || icon.isEmpty()) {
    const icnsPath = path.join(appBundlePath, "Contents", "Resources", "AppIcon.icns");
    if (fs.existsSync(icnsPath)) {
      const fromIcns = nativeImage.createFromPath(icnsPath);
      if (!fromIcns.isEmpty()) {
        icon = fromIcns;
      }
    }
  }
  if (!icon || icon.isEmpty()) {
    icon = fallbackDragIcon();
  }

  const dragIcon = icon.resize({ width: 64, height: 64 });
  const previewIcon = icon.resize({ width: 128, height: 128 });
  cachedAsset = {
    appBundlePath,
    dragIcon,
    iconDataUrl: previewIcon.toDataURL(),
  };
  return cachedAsset;
}

/**
 * Synchronously start an OS-native file drag for CuaDriver.app.
 * Must run synchronously inside ipcMain.on so macOS NSEvent drag tracking stays valid.
 */
export function startCuaAppNativeDrag(sender: WebContents): boolean {
  if (process.platform !== "darwin") {
    return false;
  }
  const resolvedPath = cachedAsset?.appBundlePath ?? resolveCuaDriverBinary().appBundlePath;
  if (!resolvedPath || !fs.existsSync(resolvedPath)) {
    return false;
  }
  let icon = cachedAsset?.appBundlePath === resolvedPath ? cachedAsset.dragIcon : undefined;
  if (!icon || icon.isEmpty()) {
    const icnsPath = path.join(resolvedPath, "Contents", "Resources", "AppIcon.icns");
    if (fs.existsSync(icnsPath)) {
      const fromIcns = nativeImage.createFromPath(icnsPath);
      if (!fromIcns.isEmpty()) {
        icon = fromIcns.resize({ width: 64, height: 64 });
      }
    }
  }
  if (!icon || icon.isEmpty()) {
    icon = fallbackDragIcon();
  }
  sender.startDrag({
    file: resolvedPath,
    icon,
  });
  return true;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildHelperHtml(asset: CachedCuaDragAsset): string {
  const safeIcon = escapeHtml(asset.iconDataUrl);
  const safePath = escapeHtml(asset.appBundlePath);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>CuaDriver.app</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f6f7;
    --card: #ffffff;
    --border: rgba(15, 23, 42, 0.12);
    --border-dashed: rgba(59, 130, 246, 0.45);
    --text: #111827;
    --muted: #6b7280;
    --accent-bg: rgba(59, 130, 246, 0.08);
    --btn-bg: rgba(15, 23, 42, 0.06);
    --btn-hover: rgba(15, 23, 42, 0.11);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1c1c1e;
      --card: #2c2c2e;
      --border: rgba(255, 255, 255, 0.12);
      --border-dashed: rgba(96, 165, 250, 0.55);
      --text: #f5f5f7;
      --muted: #a1a1aa;
      --accent-bg: rgba(96, 165, 250, 0.12);
      --btn-bg: rgba(255, 255, 255, 0.1);
      --btn-hover: rgba(255, 255, 255, 0.16);
    }
  }
  * { box-sizing: border-box; user-select: none; -webkit-user-select: none; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    background: var(--bg);
    color: var(--text);
    overflow: hidden;
  }
  .titlebar {
    height: 32px;
    -webkit-app-region: drag;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
  }
  .wrap {
    padding: 4px 16px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: calc(100% - 32px);
  }
  .drag-card {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    background: var(--card);
    border: 1.5px dashed var(--border-dashed);
    border-radius: 14px;
    padding: 14px 12px;
    cursor: grab;
    transition: transform 0.12s ease, background 0.12s ease, border-color 0.12s ease;
  }
  .drag-card:hover {
    background: var(--accent-bg);
  }
  .drag-card:active {
    cursor: grabbing;
    transform: scale(0.98);
  }
  .app-icon {
    width: 64px;
    height: 64px;
    border-radius: 14px;
    pointer-events: none;
  }
  .app-name {
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .hint {
    font-size: 12px;
    line-height: 1.45;
    color: var(--muted);
    text-align: center;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  button {
    flex: 1;
    border: 1px solid var(--border);
    background: var(--btn-bg);
    color: var(--text);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  button:hover {
    background: var(--btn-hover);
  }
</style>
</head>
<body>
  <div class="titlebar">拖拽授权 Cua Driver</div>
  <div class="wrap">
    <div id="dragCard" class="drag-card" draggable="true" title="${safePath}">
      <img class="app-icon" src="${safeIcon}" alt="CuaDriver.app" draggable="false" />
      <div class="app-name">CuaDriver.app</div>
      <div class="hint">按住上方图标，直接拖进「系统设置」的权限列表中</div>
    </div>
    <div class="actions">
      <button id="revealBtn" type="button">在访达中显示</button>
      <button id="closeBtn" type="button">关闭</button>
    </div>
  </div>
  <script>
    const card = document.getElementById("dragCard");
    card.addEventListener("dragstart", (event) => {
      event.preventDefault();
      window.eco?.startComputerUseCuaDrag?.();
    });
    document.getElementById("revealBtn").addEventListener("click", () => {
      window.eco?.revealComputerUseCuaApp?.();
    });
    document.getElementById("closeBtn").addEventListener("click", () => {
      window.close();
    });
  </script>
</body>
</html>`;
}

export async function openCuaDragHelperWindow(options: {
  preloadPath: string;
  appBundlePath?: string;
}): Promise<{ opened: boolean; appBundlePath?: string }> {
  if (process.platform !== "darwin") {
    return { opened: false };
  }
  const asset = await primeCuaDragAsset(options.appBundlePath);
  if (!asset) {
    return { opened: false };
  }

  if (helperWindow && !helperWindow.isDestroyed()) {
    helperWindow.show();
    helperWindow.focus();
    return { opened: true, appBundlePath: asset.appBundlePath };
  }

  const workArea = screen.getPrimaryDisplay().workArea;
  const width = 276;
  const height = 272;
  const x = Math.max(workArea.x + 24, workArea.x + Math.min(48, Math.floor(workArea.width * 0.04)));
  const y = Math.max(workArea.y + 40, workArea.y + Math.floor((workArea.height - height) * 0.25));

  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    resizable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    show: false,
    title: "CuaDriver.app",
    type: "panel",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 12, y: 11 },
    webPreferences: {
      preload: options.preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on("page-title-updated", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("closed", () => {
    if (helperWindow === win) {
      helperWindow = undefined;
    }
  });
  helperWindow = win;

  const htmlFile = path.join(os.tmpdir(), `mori-cua-drag-helper-${process.pid}.html`);
  fs.writeFileSync(htmlFile, buildHelperHtml(asset), { mode: 0o600 });
  helperHtmlPath = htmlFile;

  try {
    await win.loadFile(htmlFile);
    if (!win.isDestroyed()) {
      win.show();
    }
    return { opened: true, appBundlePath: asset.appBundlePath };
  } catch (error) {
    if (!win.isDestroyed()) {
      win.destroy();
    }
    helperWindow = undefined;
    throw error;
  }
}

export function closeCuaDragHelperWindow(): void {
  if (helperWindow && !helperWindow.isDestroyed()) {
    helperWindow.close();
  }
  helperWindow = undefined;
  if (helperHtmlPath) {
    try {
      fs.rmSync(helperHtmlPath, { force: true });
    } catch {
      // ignore
    }
    helperHtmlPath = undefined;
  }
}
