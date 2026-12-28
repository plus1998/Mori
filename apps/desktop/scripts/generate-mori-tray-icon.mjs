#!/usr/bin/env node
/**
 * Generate the macOS menu-bar template icons for Mori Bud (-10° fine outline + solid twin sprout).
 *
 * Outputs (committed):
 *   apps/desktop/packaging/mori-tray.png        (22x22 @1x)
 *   apps/desktop/packaging/mori-tray@2x.png     (44x44 @2x)
 *   apps/desktop/packaging/mori-tray-unread.png
 *   apps/desktop/packaging/mori-tray-unread@2x.png
 *
 * Run: bun scripts/generate-mori-tray-icon.mjs (or node scripts/generate-mori-tray-icon.mjs)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderMoriTrayIconPng } from "../src/main/mori-tray-icon.ts";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packagingDir = path.resolve(scriptDir, "..", "packaging");

fs.mkdirSync(packagingDir, { recursive: true });
for (const [name, size, unreadCount] of [
  ["mori-tray.png", 22, 0],
  ["mori-tray@2x.png", 44, 0],
  ["mori-tray-unread.png", 22, 1],
  ["mori-tray-unread@2x.png", 44, 1],
]) {
  const png = renderMoriTrayIconPng({ size, unreadCount, appearance: "template" });
  fs.writeFileSync(path.join(packagingDir, name), png);
  console.log(`  ${name} (${size}x${size}${unreadCount ? ", unread" : ""})`);
}
