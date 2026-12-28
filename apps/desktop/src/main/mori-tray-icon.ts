import { crc32, deflateSync } from "node:zlib";

export type MoriTrayIconAppearance = "template" | "dark" | "light";

/** Mint-teal (#26CFA0) accent used for the static unread numeric bubble. */
export const MORI_TRAY_BADGE_RGB = [38, 207, 160] as const;

const DESIGN_SIZE = 24;
const SUPERSAMPLE = 8;
const TILT_RAD = (-10 * Math.PI) / 180;
const TILT_COS = Math.cos(-TILT_RAD);
const TILT_SIN = Math.sin(-TILT_RAD);
const TILT_CX = 12;
const TILT_CY = 13.5;

type Point = readonly [number, number];

function sampleCubic(p0: Point, p1: Point, p2: Point, p3: Point, steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    out.push([
      mt2 * mt * p0[0] + 3 * mt2 * t * p1[0] + 3 * mt * t2 * p2[0] + t2 * t * p3[0],
      mt2 * mt * p0[1] + 3 * mt2 * t * p1[1] + 3 * mt * t2 * p2[1] + t2 * t * p3[1],
    ]);
  }
  return out;
}

function sampleQuad(p0: Point, p1: Point, p2: Point, steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
  return out;
}

function joinSegments(segments: Point[][]): Point[] {
  const out: Point[] = [];
  for (const seg of segments) {
    for (let i = 0; i < seg.length; i++) {
      if (out.length > 0 && i === 0) continue;
      out.push(seg[i]!);
    }
  }
  return out;
}

// Pre-sampled approved Mori Bud (-10° tilted, 1.0px fine outline + natural solid twin sprout + smiling ^ ^)
const BODY_POLY = joinSegments([
  sampleCubic([12, 8.8], [16.5, 8.8], [19.5, 11.3], [19.5, 15.1], 20),
  sampleCubic([19.5, 15.1], [19.5, 18.8], [16.7, 21.0], [12, 21.0], 20),
  sampleCubic([12, 21.0], [7.3, 21.0], [4.5, 18.8], [4.5, 15.1], 20),
  sampleCubic([4.5, 15.1], [4.5, 11.3], [7.5, 8.8], [12, 8.8], 20),
]);

const LEFT_LEAF_POLY = joinSegments([
  sampleCubic([11.8, 7.9], [11.3, 5.5], [9.6, 4.0], [7.7, 4.6], 18),
  sampleCubic([7.7, 4.6], [7.2, 6.3], [9.0, 7.8], [11.8, 7.9], 18),
]);

const RIGHT_LEAF_POLY = joinSegments([
  sampleCubic([12.2, 7.9], [12.6, 4.9], [14.7, 3.1], [16.9, 3.9], 18),
  sampleCubic([16.9, 3.9], [17.2, 5.9], [15.1, 7.7], [12.2, 7.9], 18),
]);

const LEFT_EYE_POLY = sampleQuad([8.0, 15.3], [9.3, 13.3], [10.6, 15.3], 14);
const RIGHT_EYE_POLY = sampleQuad([13.4, 15.3], [14.7, 13.3], [16.0, 15.3], 14);

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distToPolyline(px: number, py: number, poly: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    const d = distToSegment(px, py, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

function pointInPolygon(px: number, py: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0];
    const yi = poly[i]![1];
    const xj = poly[j]![0];
    const yj = poly[j]![1];
    const intersect = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isBudPixel(px: number, py: number): boolean {
  // Rotate sample into Bud's local upright coordinate frame (inverse of -10° tilt).
  const dx = px - TILT_CX;
  const dy = py - TILT_CY;
  const lx = TILT_CX + dx * TILT_COS - dy * TILT_SIN;
  const ly = TILT_CY + dx * TILT_SIN + dy * TILT_COS;

  // Quick bounding-box reject
  if (lx < 3.6 || lx > 20.4 || ly < 2.8 || ly > 21.8) return false;

  // 1.0px fine body outline
  if (distToPolyline(lx, ly, BODY_POLY) <= 0.5) return true;
  // 1.05px stem connector
  if (distToSegment(lx, ly, 12, 8.8, 12, 7.5) <= 0.525) return true;
  // Natural plump solid twin sprout leaves
  if (ly <= 8.5) {
    if (pointInPolygon(lx, ly, LEFT_LEAF_POLY)) return true;
    if (pointInPolygon(lx, ly, RIGHT_LEAF_POLY)) return true;
  }
  // 1.0px gentle smiling ^ ^ eyes
  if (ly >= 12.6 && ly <= 16.2) {
    if (distToPolyline(lx, ly, LEFT_EYE_POLY) <= 0.5) return true;
    if (distToPolyline(lx, ly, RIGHT_EYE_POLY) <= 0.5) return true;
  }
  return false;
}

// Clean rounded geometric vector glyphs in normalized [-1, 1] x [-1, 1] coordinates.
function makeGlyphStrokes(char: string): Point[][] {
  switch (char) {
    case "1":
      return [
        [[-0.45, -0.58], [0.08, -1.0], [0.08, 1.0]],
        [[-0.48, 1.0], [0.58, 1.0]],
      ];
    case "2":
      return [
        joinSegments([
          sampleCubic([-0.72, -0.45], [-0.72, -1.05], [0.75, -1.08], [0.72, -0.35], 12),
          sampleQuad([0.72, -0.35], [0.68, 0.15], [-0.74, 1.0], 10),
          [[-0.74, 1.0], [0.78, 1.0]],
        ]),
      ];
    case "3":
      return [
        joinSegments([
          sampleCubic([-0.68, -0.62], [-0.45, -1.08], [0.75, -1.06], [0.72, -0.42], 12),
          sampleCubic([0.72, -0.42], [0.72, -0.05], [0.25, -0.02], [-0.15, -0.02], 10),
        ]),
        joinSegments([
          sampleCubic([-0.15, -0.02], [0.42, -0.02], [0.80, 0.10], [0.78, 0.52], 12),
          sampleCubic([0.78, 0.52], [0.76, 1.08], [-0.48, 1.08], [-0.74, 0.62], 12),
        ]),
      ];
    case "4":
      return [
        [[0.36, 1.0], [0.36, -1.0], [-0.82, 0.34], [0.84, 0.34]],
      ];
    case "5":
      return [
        joinSegments([
          [[0.66, -1.0], [-0.62, -1.0], [-0.68, -0.10]],
          sampleCubic([-0.68, -0.10], [-0.25, -0.32], [0.78, -0.25], [0.76, 0.42], 12),
          sampleCubic([0.76, 0.42], [0.74, 1.08], [-0.42, 1.08], [-0.74, 0.66], 12),
        ]),
      ];
    case "6":
      return [
        joinSegments([
          sampleCubic([0.62, -0.76], [0.22, -1.12], [-0.78, -0.82], [-0.76, 0.32], 14),
          sampleCubic([-0.76, 0.32], [-0.76, 1.10], [0.76, 1.10], [0.76, 0.36], 14),
          sampleCubic([0.76, 0.36], [0.76, -0.32], [-0.68, -0.32], [-0.74, 0.30], 14),
        ]),
      ];
    case "7":
      return [
        [[-0.74, -1.0], [0.76, -1.0], [-0.22, 1.0]],
      ];
    case "8":
      return [
        joinSegments([
          sampleCubic([0, -0.04], [-0.82, -0.04], [-0.82, -1.0], [0, -1.0], 12),
          sampleCubic([0, -1.0], [0.82, -1.0], [0.82, -0.04], [0, -0.04], 12),
        ]),
        joinSegments([
          sampleCubic([0, -0.04], [-0.88, -0.04], [-0.88, 1.0], [0, 1.0], 12),
          sampleCubic([0, 1.0], [0.88, 1.0], [0.88, -0.04], [0, -0.04], 12),
        ]),
      ];
    case "9":
      return [
        joinSegments([
          sampleCubic([-0.62, 0.76], [-0.22, 1.12], [0.78, 0.82], [0.76, -0.32], 14),
          sampleCubic([0.76, -0.32], [0.76, -1.10], [-0.76, -1.10], [-0.76, -0.36], 14),
          sampleCubic([-0.76, -0.36], [-0.76, 0.32], [0.68, 0.32], [0.74, -0.30], 14),
        ]),
      ];
    case "+":
      return [
        [[-0.85, 0], [0.85, 0]],
        [[0, -0.85], [0, 0.85]],
      ];
    default:
      return [];
  }
}

const GLYPH_CACHE = new Map<string, Point[][]>();

function getGlyphStrokes(char: string): Point[][] {
  let strokes = GLYPH_CACHE.get(char);
  if (!strokes) {
    strokes = makeGlyphStrokes(char);
    GLYPH_CACHE.set(char, strokes);
  }
  return strokes;
}

function isGlyphPixel(px: number, py: number, char: string, cx: number, cy: number, halfW: number, halfH: number, radius: number): boolean {
  if (Math.abs(px - cx) > halfW + radius + 0.3 || Math.abs(py - cy) > halfH + radius + 0.3) return false;
  const strokes = getGlyphStrokes(char);
  for (const poly of strokes) {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i]!;
      const b = poly[i + 1]!;
      const d = distToSegment(
        px,
        py,
        cx + a[0] * halfW,
        cy + a[1] * halfH,
        cx + b[0] * halfW,
        cy + b[1] * halfH,
      );
      if (d <= radius) return true;
    }
  }
  return false;
}

function distToRoundedRect(px: number, py: number, cx: number, cy: number, halfW: number, halfH: number, r: number): number {
  const qx = Math.abs(px - cx) - (halfW - r);
  const qy = Math.abs(py - cy) - (halfH - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

export function formatMoriTrayBadgeLabel(unreadCount: number): string {
  const normalized = Math.max(0, Math.floor(unreadCount));
  if (normalized <= 0) return "";
  return normalized > 9 ? "9+" : String(normalized);
}

function inkColorForAppearance(appearance: MoriTrayIconAppearance): readonly [number, number, number, number] {
  if (appearance === "dark") return [244, 247, 251, 242];
  if (appearance === "light") return [22, 26, 32, 232];
  return [0, 0, 0, 255];
}

export function renderMoriTrayIconRgba(options: {
  size: number;
  unreadCount?: number;
  appearance?: MoriTrayIconAppearance;
}): { data: Uint8Array; width: number; height: number } {
  const size = Math.max(1, Math.round(options.size));
  const label = formatMoriTrayBadgeLabel(options.unreadCount ?? 0);
  const appearance = options.appearance ?? (label ? "dark" : "template");
  const [inkR, inkG, inkB, inkA] = inkColorForAppearance(appearance);
  const [badgeR, badgeG, badgeB] = MORI_TRAY_BADGE_RGB;

  const isWide = label.length > 1;
  const badgeCx = isWide ? 18.0 : 18.7;
  const badgeCy = 5.7;
  const badgeHalfW = isWide ? 5.5 : 4.3;
  const badgeHalfH = 4.3;
  const badgeRadius = 4.3;
  const haloExpand = 0.85;

  const data = new Uint8Array(size * size * 4);
  const sampleCount = SUPERSAMPLE * SUPERSAMPLE;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sumA = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        const py = ((y + (sy + 0.5) / SUPERSAMPLE) / size) * DESIGN_SIZE;
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const px = ((x + (sx + 0.5) / SUPERSAMPLE) / size) * DESIGN_SIZE;

          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;

          if (label) {
            const dBadge = isWide
              ? distToRoundedRect(px, py, badgeCx, badgeCy, badgeHalfW, badgeHalfH, badgeRadius)
              : Math.hypot(px - badgeCx, py - badgeCy) - badgeRadius;

            if (dBadge <= 0) {
              // Inside mint-teal bubble: check white numeral
              const inText = isWide
                ? isGlyphPixel(px, py, "9", 16.2, badgeCy, 1.28, 1.85, 0.50) ||
                  isGlyphPixel(px, py, "+", 19.75, badgeCy + 0.05, 1.15, 1.15, 0.48)
                : isGlyphPixel(px, py, label, badgeCx, badgeCy + 0.05, 1.42, 2.02, 0.56);

              if (appearance === "template") {
                if (!inText) {
                  r = 0;
                  g = 0;
                  b = 0;
                  a = 1;
                }
              } else if (inText) {
                r = 255;
                g = 255;
                b = 255;
                a = 1;
              } else {
                r = badgeR;
                g = badgeG;
                b = badgeB;
                a = 1;
              }
            } else if (dBadge > haloExpand && isBudPixel(px, py)) {
              r = inkR;
              g = inkG;
              b = inkB;
              a = inkA / 255;
            }
          } else if (isBudPixel(px, py)) {
            r = inkR;
            g = inkG;
            b = inkB;
            a = inkA / 255;
          }

          if (a > 0) {
            sumA += a;
            sumR += r * a;
            sumG += g * a;
            sumB += b * a;
          }
        }
      }

      const o = (y * size + x) * 4;
      if (sumA > 0) {
        data[o] = Math.round(sumR / sumA);
        data[o + 1] = Math.round(sumG / sumA);
        data[o + 2] = Math.round(sumB / sumA);
        data[o + 3] = Math.min(255, Math.round((sumA / sampleCount) * 255));
      }
    }
  }

  return { data, width: size, height: size };
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function writeUint32BE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  writeUint32BE(out, 0, data.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeUint32BE(out, 8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)) >>> 0);
  return out;
}

export function encodeRgbaBufferToPng(image: { data: Uint8Array; width: number; height: number }): Uint8Array {
  const { data, width, height } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const chunks = [
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", new Uint8Array(deflateSync(raw))),
    makePngChunk("IEND", new Uint8Array(0)),
  ];
  const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export function renderMoriTrayIconPng(options: {
  size: number;
  unreadCount?: number;
  appearance?: MoriTrayIconAppearance;
}): Uint8Array {
  return encodeRgbaBufferToPng(renderMoriTrayIconRgba(options));
}
