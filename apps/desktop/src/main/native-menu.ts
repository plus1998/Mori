import type { BaseWindow, BrowserWindow, MenuItemConstructorOptions } from "electron";
import type { AppMenuCommand } from "../shared/ipc";
import { translateCatalog, type I18nKey } from "../shared/i18n-catalogs";
import type { AppLocale } from "../shared/locale";
import { defaultShortcutBindings, type ShortcutBindings } from "../shared/keyboard-shortcuts";

export type AppMenuCommandDispatcher = (
  command: AppMenuCommand,
  browserWindow: BaseWindow | undefined,
) => void;

function commandItem(
  label: string,
  command: AppMenuCommand,
  dispatch: AppMenuCommandDispatcher,
  accelerator?: string,
): MenuItemConstructorOptions {
  return {
    label,
    id: command,
    ...(accelerator ? { accelerator } : {}),
    click: (_menuItem, browserWindow) => dispatch(command, browserWindow),
  };
}

export function buildApplicationMenuTemplate(
  appName: string,
  platform: NodeJS.Platform,
  dispatch: AppMenuCommandDispatcher,
  bindings: ShortcutBindings = defaultShortcutBindings(platform),
  resolveDevToolsWindow?: () => BrowserWindow | undefined,
  locale: AppLocale = "en-US",
): MenuItemConstructorOptions[] {
  const isMac = platform === "darwin";
  const t = (key: I18nKey) => translateCatalog(locale, key, { name: appName });
  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { role: "about", label: t("native.menu.about") },
        { type: "separator" },
        { role: "services", label: t("native.menu.services") },
        { type: "separator" },
        { role: "hide", label: t("native.menu.hide") },
        { role: "hideOthers", label: t("native.menu.hideOthers") },
        { role: "unhide", label: t("native.menu.unhide") },
        { type: "separator" },
        { role: "quit", label: t("native.menu.quitApp") },
      ],
    });
  }

  template.push(
    {
      label: t("native.menu.file"),
      submenu: [
        commandItem(t("native.menu.newChat"), "new-chat", dispatch, "CmdOrCtrl+N"),
        commandItem(t("native.menu.openFolder"), "open-folder", dispatch, "CmdOrCtrl+O"),
        commandItem(t("native.menu.assistant"), "open-mori", dispatch),
        commandItem(t("native.menu.scheduledTasks"), "open-scheduling", dispatch),
        commandItem(t("native.menu.imageLibrary"), "open-image-library", dispatch),
        commandItem(t("native.menu.todos"), "open-todos", dispatch),
        commandItem(t("native.menu.quotaPool"), "open-codex-quota-pool", dispatch),
        commandItem(t("native.menu.search"), "open-search", dispatch),
        commandItem(t("native.menu.settings"), "open-settings", dispatch),
        { type: "separator" },
        isMac ? { role: "close", label: t("native.menu.close") } : { role: "quit", label: t("native.menu.quit") },
      ],
    },
    {
      label: t("native.menu.edit"),
      submenu: [
        { role: "undo", label: t("native.menu.undo") },
        { role: "redo", label: t("native.menu.redo") },
        { type: "separator" },
        { role: "cut", label: t("native.menu.cut") },
        { role: "copy", label: t("native.menu.copy") },
        { role: "paste", label: t("native.menu.paste") },
        { role: "selectAll", label: t("native.menu.selectAll") },
      ],
    },
    {
      label: t("native.menu.view"),
      submenu: [
        commandItem(t("native.menu.toggleSidebar"), "toggle-sidebar", dispatch, "CmdOrCtrl+B"),
        commandItem(t("native.menu.toggleBottomPanel"), "toggle-bottom-panel", dispatch),
        commandItem(t("native.menu.toggleWorkPanel"), "toggle-work-panel", dispatch),
        commandItem(t("native.menu.toggleReviewPanel"), "toggle-review-panel", dispatch),
        commandItem(t("native.menu.toggleFileTree"), "toggle-file-tree", dispatch),
        commandItem(t("native.menu.toggleBrowser"), "toggle-browser", dispatch),
        { type: "separator" },
        { role: "reload", label: t("native.menu.reload") },
        { role: "forceReload", label: t("native.menu.forceReload") },
        {
          role: "toggleDevTools",
          label: t("native.menu.toggleDevTools"),
          ...(isMac && resolveDevToolsWindow
            ? {
                // The native role targets the focused window. The pet window can
                // be focused on macOS, so always bind this menu action to the
                // desktop window instead.
                click: () => resolveDevToolsWindow()?.webContents.toggleDevTools(),
              }
            : {}),
        },
        { type: "separator" },
        { role: "resetZoom", label: t("native.menu.resetZoom") },
        { role: "zoomIn", label: t("native.menu.zoomIn") },
        { role: "zoomOut", label: t("native.menu.zoomOut") },
        { type: "separator" },
        { role: "togglefullscreen", label: t("native.menu.toggleFullscreen") },
      ],
    },
    {
      label: t("native.menu.window"),
      submenu: [
        { role: "minimize", label: t("native.menu.minimize") },
        { role: "zoom", label: t("native.menu.zoom") },
        ...(isMac
          ? ([{ type: "separator" }, { role: "front", label: t("native.menu.front") }] satisfies MenuItemConstructorOptions[])
          : ([{ role: "close", label: t("native.menu.close") }] satisfies MenuItemConstructorOptions[])),
      ],
    },
    {
      label: t("native.menu.help"),
      submenu: [commandItem(t("native.menu.checkUpdates"), "check-for-updates", dispatch)],
    },
  );

  const apply = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
    items.flatMap((item) => {
      const id = item.id;
      if (Array.isArray(item.submenu)) item.submenu = apply(item.submenu);
      if (!id || !(id in bindings)) return [item];
      const keys = bindings[id] ?? [];
      const { accelerator: _accelerator, ...unbound } = item;
      return [
        keys[0] ? { ...item, accelerator: keys[0] } : unbound,
        ...keys.slice(1).map((accelerator) => ({
          ...unbound,
          accelerator,
          visible: false,
          acceleratorWorksWhenHidden: true,
        })),
      ];
    });
  return apply(template);
}
