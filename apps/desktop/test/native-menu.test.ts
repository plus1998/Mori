import { expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import { buildApplicationMenuTemplate } from "../src/main/native-menu";
import type { AppMenuCommand } from "../src/shared/ipc";
import { defaultShortcutBindings } from "../src/shared/keyboard-shortcuts";

function submenuFor(template: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions[] {
  const submenu = template.find((item) => item.label === label)?.submenu;
  if (!Array.isArray(submenu)) {
    throw new Error(`Missing ${label} submenu`);
  }
  return submenu;
}

test("macOS app menu uses the supplied display name for native role labels", () => {
  for (const displayName of ["Mori", "Mori Dev"]) {
    const template = buildApplicationMenuTemplate(displayName, "darwin", () => {});
    const appMenu = submenuFor(template, displayName);
    for (const [role, verb] of [
      ["about", "About"],
      ["hide", "Hide"],
      ["quit", "Quit"],
    ]) {
      expect(appMenu.find((item) => item.role === role)?.label).toBe(`${verb} ${displayName}`);
    }
  }
});

test("builds File and View commands and dispatches their typed command ids", () => {
  const commands: AppMenuCommand[] = [];
  const template = buildApplicationMenuTemplate("Mori", "darwin", (command) => {
    commands.push(command);
  });
  const fileMenu = submenuFor(template, "File");
  const viewMenu = submenuFor(template, "View");
  expect(fileMenu.find((item) => item.id === "open-image-library")?.accelerator).toBe(
    "CommandOrControl+Shift+G",
  );
  expect(fileMenu.find((item) => item.id === "open-codex-quota-pool")?.accelerator).toBe(
    "CommandOrControl+Shift+Y",
  );

  expect(fileMenu.filter((item) => item.id && item.visible !== false).map((item) => item.label)).toEqual([
    "New Chat",
    "Open Folder...",
    "Mori",
    "Scheduled Tasks",
    "Image Library",
    "Todos",
    "Quota Pool",
    "Search",
    "Settings",
  ]);
  expect(viewMenu.filter((item) => item.id && item.visible !== false).map((item) => item.label)).toEqual([
    "Toggle Sidebar",
    "Toggle Bottom Panel",
    "Toggle Work Panel",
    "Toggle Review Panel",
    "Toggle File Tree",
    "Toggle Browser",
  ]);

  for (const item of [...fileMenu, ...viewMenu]) {
    if (item.click && item.visible !== false) {
      (item.click as () => void)();
    }
  }
  expect(commands).toEqual([
    "new-chat",
    "open-folder",
    "open-mori",
    "open-scheduling",
    "open-image-library",
    "open-todos",
    "open-codex-quota-pool",
    "open-search",
    "open-settings",
    "toggle-sidebar",
    "toggle-bottom-panel",
    "toggle-work-panel",
    "toggle-review-panel",
    "toggle-file-tree",
    "toggle-browser",
  ]);
});

test("preserves native application, edit, view, and window roles", () => {
  const template = buildApplicationMenuTemplate("Mori", "darwin", () => {});
  const appMenu = submenuFor(template, "Mori");
  const editMenu = submenuFor(template, "Edit");
  const viewMenu = submenuFor(template, "View");
  const windowMenu = submenuFor(template, "Window");

  expect(appMenu.some((item) => item.role === "quit")).toBe(true);
  expect(editMenu.map((item) => item.role).filter(Boolean)).toEqual([
    "undo",
    "redo",
    "cut",
    "copy",
    "paste",
    "selectAll",
  ]);
  expect(viewMenu.some((item) => item.role === "toggleDevTools")).toBe(true);
  expect(windowMenu.some((item) => item.role === "minimize")).toBe(true);

  const linuxTemplate = buildApplicationMenuTemplate("Mori", "linux", () => {});
  expect(linuxTemplate[0]?.label).toBe("File");
  expect(submenuFor(linuxTemplate, "File").some((item) => item.role === "quit")).toBe(true);
});

test("macOS toggle DevTools targets the resolved desktop window", () => {
  let toggles = 0;
  const desktopWindow = {
    webContents: { toggleDevTools: () => { toggles += 1; } },
  };
  const template = buildApplicationMenuTemplate(
    "Mori",
    "darwin",
    () => {},
    defaultShortcutBindings("darwin"),
    () => desktopWindow as never,
  );
  const item = submenuFor(template, "View").find((entry) => entry.role === "toggleDevTools");

  expect(item?.click).toBeDefined();
  (item?.click as () => void)();
  expect(toggles).toBe(1);
});

test("custom accelerators replace defaults, cleared roles stay unbound, aliases dispatch", () => {
  const commands: AppMenuCommand[] = [];
  const bindings = {
    ...defaultShortcutBindings("darwin"),
    "new-chat": ["Alt+N", "Control+Shift+N"],
    "open-todos": ["Alt+T"],
    "open-image-library": ["Alt+G"],
  };
  const template = buildApplicationMenuTemplate(
    "Mori",
    "darwin",
    (command) => commands.push(command),
    bindings,
  );
  const file = submenuFor(template, "File");
  expect(file.filter((item) => item.id === "new-chat").map((item) => item.accelerator)).toEqual([
    "Alt+N",
    "Control+Shift+N",
  ]);
  const alias = file.find((item) => item.id === "new-chat" && item.visible === false);
  expect(alias?.acceleratorWorksWhenHidden).toBe(true);
  (alias?.click as () => void)();
  expect(commands).toEqual(["new-chat"]);
  expect(file.find((item) => item.id === "open-todos")?.accelerator).toBe("Alt+T");
  expect(file.find((item) => item.id === "open-image-library")?.accelerator).toBe("Alt+G");
});

test("native menu roles retain Electron defaults across platforms", () => {
  for (const platform of ["darwin", "win32", "linux"] as const) {
    const template = buildApplicationMenuTemplate("Mori", platform, () => {});
    for (const [menu, roles] of [
      ["Edit", ["undo", "redo", "cut", "copy", "paste", "selectAll"]],
      ["View", ["reload", "forceReload", "toggleDevTools", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"]],
      ["Window", ["minimize"]],
    ] as const) {
      for (const role of roles) {
        const item = submenuFor(template, menu).find((entry) => entry.role === role);
        expect(item).toBeDefined();
        expect(item?.accelerator).toBeUndefined();
        expect(item?.registerAccelerator).toBeUndefined();
      }
    }
  }
});


test("both locale choices localize native menus without altering commands or shortcuts", () => {
  for (const platform of ["darwin", "win32", "linux"] as const) {
    const bindings = { ...defaultShortcutBindings(platform), "new-chat": ["Alt+N", "Control+Shift+N"] };
    const english = buildApplicationMenuTemplate("Mori Dev", platform, () => {}, bindings, undefined, "en-US");
    const chinese = buildApplicationMenuTemplate("Mori Dev", platform, () => {}, bindings, undefined, "zh-CN");
    const flatten = (menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => menu.flatMap(item => [item, ...(Array.isArray(item.submenu) ? flatten(item.submenu) : [])]);
    const shape = (menu: MenuItemConstructorOptions[]) => flatten(menu).map(({ id, role, accelerator, visible, acceleratorWorksWhenHidden, type }) => ({ id, role, accelerator, visible, acceleratorWorksWhenHidden, type }));
    expect(shape(english)).toEqual(shape(chinese));
    expect(english.map(item => item.label)).toContain("File");
    expect(chinese.map(item => item.label)).toContain("文件");
    expect(submenuFor(chinese, "文件").find(item => item.id === "new-chat")?.label).toBe("新建会话");
    expect(submenuFor(chinese, "视图").find(item => item.role === "reload")?.label).toBe("重新加载");
    expect(submenuFor(english, "View").find(item => item.role === "reload")?.label).toBe("Reload");
    expect(flatten(english).every(item => !item.label || !/[\u3400-\u9fff]/.test(item.label))).toBe(true);
    if (platform === "darwin") expect(submenuFor(chinese, "Mori Dev").find(item => item.role === "quit")?.label).toBe("退出 Mori Dev");
  }
});
