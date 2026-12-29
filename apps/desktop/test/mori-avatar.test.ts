import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MoriAssistantStore, parseAssistantSettings } from "../src/main/mori-assistant-store";
import {
  BUILTIN_MASCOT_KEYS,
  FOREST_MASCOT_KEYS,
  OCEAN_MASCOT_KEYS,
  WORK_MASCOT_PICK_ORDER,
  builtinMascotAvatar,
  defaultBuiltinMascotForAssistant,
  isBuiltinMascotKey,
  isCustomAvatarImage,
  petAvatar,
  moriAvatarCrop,
  pickNextBuiltinMascot,
  type MoriAvatarSettings,
} from "../src/shared/mori-avatar";
import { computeNormalizedGaze, computePetGazeDirection } from "../src/renderer/MoriMascot";
import { encodeRgbaToPng } from "../scripts/png-rgba.mjs";

const avatar: MoriAvatarSettings = { petKey: "codex:doro", animation: "idle", frame: 0, zoom: 1.3 };

test("legacy settings keep the original avatar and independent pet selection survives save/load", async () => {
  expect(parseAssistantSettings({ petKey: "codex:clawd" }).avatar).toBeNull();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-avatar-test-"));
  try {
    const store = new MoriAssistantStore(path.join(dir, "assistant.json"));
    store.state.settings = parseAssistantSettings({ avatar, petKey: "codex:clawd" });
    await store.save();
    const restored = new MoriAssistantStore(store.filePath);
    await restored.load();
    expect(restored.state.settings.avatar).toEqual(avatar);
    expect(restored.state.settings.petKey).toBe("codex:clawd");
    expect(parseAssistantSettings({ ...restored.state.settings, avatar: null }).avatar).toBeNull();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("invalid avatar sources, poses, frames and zooms fail explicitly", () => {
  for (const value of [[], "doro", {}, { ...avatar, petKey: "file:/tmp/pet" },
    { ...avatar, petKey: "codex:../doro" }, { ...avatar, animation: "__proto__" },
    { ...avatar, frame: 6 }, { ...avatar, frame: -1 }, { ...avatar, frame: 0.5 },
    { ...avatar, zoom: NaN }, { ...avatar, zoom: 0.9 }, { ...avatar, zoom: 2.6 }]) {
    expect(() => parseAssistantSettings({ avatar: value })).toThrow("头像设置");
  }
});

test("portrait crop measures only its selected frame and zoom keeps the head visible", () => {
  const width = 1536;
  const pixels = new Uint8ClampedArray(width * 208 * 4);
  const fill = (column: number, x: number, y: number, w: number, h: number) => {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++)
      pixels[(row * width + column * 192 + col) * 4 + 3] = 255;
  };
  fill(0, 60, 20, 70, 160);
  fill(1, 0, 0, 192, 208);
  const full = moriAvatarCrop(pixels, width, { ...avatar, zoom: 1 });
  const head = moriAvatarCrop(pixels, width, { ...avatar, zoom: 2 });
  expect(full.x + full.size / 2).toBeCloseTo(95);
  expect(full.size).toBeCloseTo(179.2);
  expect(head.size).toBeCloseTo(full.size / 2);
  expect(head.y).toBeLessThan(20);
  expect(head.y + head.size).toBeGreaterThan(80);
  expect(() => moriAvatarCrop(pixels, width, { ...avatar, frame: 2 })).toThrow("头像帧为空");
});

test("all 10 builtin Forest and Ocean mascots validate, persist, and reject unknown builtin ids", async () => {
  expect(FOREST_MASCOT_KEYS).toEqual([
    "builtin:bud",
    "builtin:shroom",
    "builtin:chestnut",
    "builtin:bamboo",
    "builtin:clover",
  ]);
  expect(OCEAN_MASCOT_KEYS).toEqual([
    "builtin:shell",
    "builtin:jelly",
    "builtin:star",
    "builtin:whale",
    "builtin:ray",
  ]);
  expect(BUILTIN_MASCOT_KEYS).toHaveLength(10);
  for (const key of BUILTIN_MASCOT_KEYS) {
    expect(isBuiltinMascotKey(key)).toBe(true);
    expect(builtinMascotAvatar(key)).toBe(key);
    expect(parseAssistantSettings({ avatar: key }).avatar).toBe(key);
  }
  expect(isBuiltinMascotKey("builtin:unknown")).toBe(false);
  expect(defaultBuiltinMascotForAssistant("personal")).toBe("builtin:bud");
  expect(defaultBuiltinMascotForAssistant("work")).toBe("builtin:shell");

  expect(pickNextBuiltinMascot([{ kind: "personal", avatar: null }])).toBe("builtin:shell");
  expect(
    pickNextBuiltinMascot([
      { kind: "personal", avatar: null },
      { kind: "work", avatar: null },
    ]),
  ).toBe("builtin:shroom");
  expect(
    pickNextBuiltinMascot([
      { kind: "personal", avatar: "builtin:bud" },
      { kind: "work", avatar: "builtin:shell" },
      { kind: "work", avatar: "builtin:shroom" },
    ]),
  ).toBe("builtin:whale");
  expect(
    pickNextBuiltinMascot(WORK_MASCOT_PICK_ORDER.map((avatar) => ({ kind: "work" as const, avatar }))),
  ).toBe("builtin:shell");

  expect(() => parseAssistantSettings({ avatar: "builtin:unknown" })).toThrow("头像设置");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-mascot-test-"));
  try {
    const store = new MoriAssistantStore(path.join(dir, "assistant.json"));
    store.state.settings = parseAssistantSettings({ avatar: "builtin:whale", name: "小鲸" });
    await store.save();
    const restored = new MoriAssistantStore(store.filePath);
    await restored.load();
    expect(restored.state.settings.avatar).toBe("builtin:whale");
    expect(restored.state.settings.name).toBe("小鲸");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("gaze helpers track pointer direction and reset cleanly when absent", () => {
  expect(computeNormalizedGaze({ x: 100, y: 100 }, null)).toEqual({ nx: 0, ny: 0 });
  const right = computeNormalizedGaze({ x: 100, y: 100 }, { x: 400, y: 100 });
  expect(right.nx).toBeCloseTo(1);
  expect(right.ny).toBeCloseTo(0);
  const upLeft = computeNormalizedGaze({ x: 100, y: 100 }, { x: 0, y: 0 });
  expect(upLeft.nx).toBeLessThan(0);
  expect(upLeft.ny).toBeLessThan(0);

  expect(computePetGazeDirection({ x: 100, y: 100 }, null)).toBeNull();
  expect(computePetGazeDirection({ x: 100, y: 100 }, { x: 105, y: 102 })).toBeNull();
  expect(computePetGazeDirection({ x: 100, y: 100 }, { x: 200, y: 100 })).toBe(0); // East
  expect(computePetGazeDirection({ x: 100, y: 100 }, { x: 100, y: 200 })).toBe(4); // South
  expect(computePetGazeDirection({ x: 100, y: 100 }, { x: 0, y: 100 })).toBe(8);   // West
  expect(computePetGazeDirection({ x: 100, y: 100 }, { x: 100, y: 0 })).toBe(12);  // North
});

test("one persisted avatar replaces every previous visual source without changing the independent floating pet", async () => {
  const width=128,height=128;
  const data=new Uint8Array(width*height*4).fill(255);
  const png=encodeRgbaToPng({width,height,data});
  const image="data:image/png;base64,"+Buffer.from(png).toString("base64");
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mori-avatar-exclusive-"));
  try{
    const store=new MoriAssistantStore(path.join(dir,"assistant.json"));
    const reload=async()=>{const restored=new MoriAssistantStore(store.filePath);await restored.load();return restored.state.settings;};
    store.state.settings=parseAssistantSettings({avatar:"builtin:whale",petKey:"codex:clawd"});
    await store.save();
    store.state.settings=parseAssistantSettings({...await reload(),avatar:image});
    await store.save();
    const custom=await reload();
    expect(custom.avatar).toBe(image);
    expect(isCustomAvatarImage(custom.avatar)).toBe(true);
    expect(builtinMascotAvatar(custom.avatar)).toBeNull();
    expect(petAvatar(custom.avatar)).toBeNull();
    expect(custom.petKey).toBe("codex:clawd");
    store.state.settings=parseAssistantSettings({...custom,avatar});
    await store.save();
    expect((await reload()).avatar).toEqual(avatar);
    store.state.settings=parseAssistantSettings({...await reload(),avatar:"builtin:jelly"});
    await store.save();
    const builtin=await reload();
    expect(builtin.avatar).toBe("builtin:jelly");
    expect(isCustomAvatarImage(builtin.avatar)).toBe(false);
    expect(builtin.petKey).toBe("codex:clawd");
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
