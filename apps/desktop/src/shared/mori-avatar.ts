import { MORI_PET_ANIMATIONS, MORI_PET_CELL_HEIGHT, MORI_PET_CELL_WIDTH, type MoriPetAnimation } from "./mori-pet";

export interface MoriAvatarSettings {
  petKey: string;
  animation: MoriPetAnimation;
  frame: number;
  zoom: number;
}

export const FOREST_MASCOT_KEYS = [
  "builtin:bud",
  "builtin:shroom",
  "builtin:chestnut",
  "builtin:bamboo",
  "builtin:clover",
] as const;

export const OCEAN_MASCOT_KEYS = [
  "builtin:shell",
  "builtin:jelly",
  "builtin:star",
  "builtin:whale",
  "builtin:ray",
] as const;

export const BUILTIN_MASCOT_KEYS = [
  ...FOREST_MASCOT_KEYS,
  ...OCEAN_MASCOT_KEYS,
] as const;

export type BuiltinMascotKey = (typeof BUILTIN_MASCOT_KEYS)[number];
const BUILTIN_MASCOT_KEY_SET: ReadonlySet<string> = new Set(BUILTIN_MASCOT_KEYS);

/** Custom assistant images store a small, local square thumbnail, never a path or the original file. */
export const WORK_AVATAR_SIZE = 128;
export const WORK_AVATAR_PREFIX = "data:image/png;base64,";
export type WorkAvatarImage = `${typeof WORK_AVATAR_PREFIX}${string}`;
export type AssistantPortrait = MoriAvatarSettings | BuiltinMascotKey | WorkAvatarImage;

export function isCustomAvatarImage(value: unknown): value is WorkAvatarImage {
  return typeof value === "string" && value.startsWith(WORK_AVATAR_PREFIX);
}

export function isBuiltinMascotKey(value: unknown): value is BuiltinMascotKey {
  return typeof value === "string" && BUILTIN_MASCOT_KEY_SET.has(value);
}

export function builtinMascotAvatar(avatar?: AssistantPortrait | null): BuiltinMascotKey | null {
  return isBuiltinMascotKey(avatar) ? avatar : null;
}

export function petAvatar(avatar?: AssistantPortrait | null): MoriAvatarSettings | null {
  return typeof avatar === "string" ? null : avatar ?? null;
}

export const WORK_MASCOT_PICK_ORDER: readonly BuiltinMascotKey[] = [
  "builtin:shell",
  "builtin:shroom",
  "builtin:whale",
  "builtin:chestnut",
  "builtin:jelly",
  "builtin:clover",
  "builtin:star",
  "builtin:bamboo",
  "builtin:ray",
  "builtin:bud",
];

export function defaultBuiltinMascotForAssistant(kind: "personal" | "work"): BuiltinMascotKey {
  return kind === "personal" ? "builtin:bud" : "builtin:shell";
}

/**
 * Pick the next distinct built-in mascot for a newly created assistant.
 * Existing assistants with `avatar == null` count as using their kind's default mascot
 * (personal -> Bud, work -> Shell). When all 10 mascots are in use, picks the least-used one.
 */
export function pickNextBuiltinMascot(
  existing: Iterable<{ kind: "personal" | "work"; avatar?: AssistantPortrait | null | undefined }>,
  order: readonly BuiltinMascotKey[] = WORK_MASCOT_PICK_ORDER,
): BuiltinMascotKey {
  const counts = new Map<BuiltinMascotKey, number>();
  for (const key of order) counts.set(key, 0);
  for (const item of existing) {
    const effective = isBuiltinMascotKey(item.avatar)
      ? item.avatar
      : item.avatar == null
        ? defaultBuiltinMascotForAssistant(item.kind)
        : null;
    if (effective && counts.has(effective)) {
      counts.set(effective, (counts.get(effective) ?? 0) + 1);
    }
  }
  let bestKey = order[0] ?? "builtin:shell";
  let bestCount = Number.POSITIVE_INFINITY;
  for (const key of order) {
    const count = counts.get(key) ?? 0;
    if (count < bestCount) {
      bestCount = count;
      bestKey = key;
      if (count === 0) break;
    }
  }
  return bestKey;
}

/** Measure only the chosen cell: other poses must not shrink a portrait. */
export function moriAvatarCrop(pixels: Uint8ClampedArray, atlasWidth: number, avatar: MoriAvatarSettings) {
  const originX = avatar.frame * MORI_PET_CELL_WIDTH;
  const originY = MORI_PET_ANIMATIONS[avatar.animation].row * MORI_PET_CELL_HEIGHT;
  let left = MORI_PET_CELL_WIDTH, top = MORI_PET_CELL_HEIGHT, right = -1, bottom = -1;
  for (let y = 0; y < MORI_PET_CELL_HEIGHT; y++) {
    for (let x = 0; x < MORI_PET_CELL_WIDTH; x++) {
      if ((pixels[((originY + y) * atlasWidth + originX + x) * 4 + 3] ?? 0) < 16) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error("所选头像帧为空，请选择其他帧。");
  const side = Math.max(right - left + 1, bottom - top + 1) * 1.12 / avatar.zoom;
  // Keep the head at the top when zooming in; include a little room for hair/accessories.
  const x = (left + right + 1 - side) / 2;
  const y = top - side * 0.06;
  return { x: originX + x, y: originY + y, size: side, originX, originY };
}
