#!/usr/bin/env node
/**
 * Generate the macOS menu-bar template icons for Mori.
 *
 * The mark is the Mori sprout (stem + two leaves) drawn monochrome (black with alpha) so macOS can tint it for light/dark menu bars. The unread variant adds a solid dot with a transparent halo at the top-right so it stays legible in both appearances.
 *
 * Outputs (committed):
 *   apps/desktop/packaging/mori-tray.png        (22x22 @1x)
 *   apps/desktop/packaging/mori-tray@2x.png    (44x44 @2x)
 *   apps/desktop/packaging/mori-tray-unread.png
 *   apps/desktop/packaging/mori-tray-unread@2x.png
 *
 * Run: bun scripts/generate-mori-tray-icon.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodeRgbaToPng } from "./png-rgba.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const packagingDir = path.resolve(scriptDir, "..", "packaging");

const SS = 8; // supersample factor

function inEllipse(x, y, cx, cy, rx, ry, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  const u = dx * cos + dy * sin;
  const v = -dx * sin + dy * cos;
  return (u / rx) ** 2 + (v / ry) ** 2 <= 1;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distToStem(x, y) {
  // Quadratic bezier stem from (22, 38) via (20, 28) to (22, 17), sampled as a polyline.
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const mt = 1 - t;
    pts.push([
      mt * mt * 22 + 2 * mt * t * 20 + t * t * 22,
      mt * mt * 38 + 2 * mt * t * 28 + t * t * 17,
    ]);
  }
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    best = Math.min(best, distToSegment(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  }
  return best;
}

function isSprout(x, y) {
  // Coordinates are in the 44px design space.
  if (distToStem(x, y) <= 1.9) return true;
  if (inEllipse(x, y, 14.5, 16.5, 8.5, 4.6, -0.62)) return true;
  if (inEllipse(x, y, 30, 14, 8.2, 4.6, 0.55)) return true;
  return false;
}

function render(size, unread) {
  const hi = size * SS;
  const hiData = new Uint8Array(hi * hi * 4);
  for (let y = 0; y < hi; y++) {
    for (let x = 0; x < hi; x++) {
      const dx = (x + 0.5) / SS;
      const dy = (y + 0.5) / SS;
      const px = (dx / size) * 44;
      const py = (dy / size) * 44;
      let alpha = 0;
      if (unread) {
        const dDot = Math.hypot(px - 36.5, py - 7.5);
        if (dDot <= 5.4) alpha = 255;
        else if (dDot <= 7.2) alpha = 0; // transparent halo around the dot
        else if (isSprout(px, py)) alpha = 255;
      } else if (isSprout(px, py)) {
        alpha = 255;
      }
      const i = (y * hi + x) * 4;
      hiData[i] = 0;
      hiData[i + 1] = 0;
      hiData[i + 2] = 0;
      hiData[i + 3] = alpha;
    }
  }
  // Box downsample.
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          sum += hiData[((y * SS + sy) * hi + (x * SS + sx)) * 4 + 3];
        }
      }
      const i = (y * size + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = Math.round(sum / (SS * SS));
    }
  }
  return encodeRgbaToPng({ data, width: size, height: size });
}

fs.mkdirSync(packagingDir, { recursive: true });
for (const [name, size, unread] of [
  ["mori-tray.png", 22, false],
  ["mori-tray@2x.png", 44, false],
  ["mori-tray-unread.png", 22, true],
  ["mori-tray-unread@2x.png", 44, true],
]) {
  fs.writeFileSync(path.join(packagingDir, name), render(size, unread));
  console.log(`  ${name} (${size}x${size}${unread ? ", unread" : ""})`);
}
