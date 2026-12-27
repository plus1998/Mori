import { describe, expect, test } from "bun:test";
import {
  MORI_TRAY_GLASS_CORNER_RADIUS,
  MORI_TRAY_GLASS_MIN_MACOS_MAJOR,
  darwinReleaseImpliesMacOS26,
  isMoriTrayGlassSupported,
  parseMacOSMajorVersion,
} from "../src/main/mori-tray-glass";

describe("parseMacOSMajorVersion", () => {
  test("parses the leading major component", () => {
    expect(parseMacOSMajorVersion("26.2.1")).toBe(26);
    expect(parseMacOSMajorVersion("26")).toBe(26);
    expect(parseMacOSMajorVersion("15.6.1")).toBe(15);
    expect(parseMacOSMajorVersion(" 27.0 ")).toBe(27);
  });

  test("returns undefined for missing or malformed versions", () => {
    expect(parseMacOSMajorVersion(undefined)).toBeUndefined();
    expect(parseMacOSMajorVersion("")).toBeUndefined();
    expect(parseMacOSMajorVersion("Tahoe")).toBeUndefined();
    expect(parseMacOSMajorVersion(".26")).toBeUndefined();
  });
});

describe("darwinReleaseImpliesMacOS26", () => {
  test("maps Darwin 25+ to macOS 26+", () => {
    expect(darwinReleaseImpliesMacOS26("25.2.0")).toBe(true);
    expect(darwinReleaseImpliesMacOS26("26.0.0")).toBe(true);
    expect(darwinReleaseImpliesMacOS26("24.6.0")).toBe(false);
    expect(darwinReleaseImpliesMacOS26(undefined)).toBe(false);
  });
});

describe("isMoriTrayGlassSupported", () => {
  test("requires macOS 26+ on darwin", () => {
    expect(isMoriTrayGlassSupported({ platform: "darwin", macOSVersion: "26.0" })).toBe(true);
    expect(isMoriTrayGlassSupported({ platform: "darwin", macOSVersion: "27.2.1" })).toBe(true);
    expect(isMoriTrayGlassSupported({ platform: "darwin", macOSVersion: "25.5" })).toBe(false);
    expect(isMoriTrayGlassSupported({ platform: "darwin", macOSVersion: "15.6" })).toBe(false);
  });

  test("falls back to the Darwin release when the system version is unknown", () => {
    expect(isMoriTrayGlassSupported({ platform: "darwin", darwinRelease: "25.0.0" })).toBe(true);
    expect(isMoriTrayGlassSupported({ platform: "darwin", darwinRelease: "24.0.0" })).toBe(false);
    expect(isMoriTrayGlassSupported({ platform: "darwin" })).toBe(false);
  });

  test("never enables glass off macOS", () => {
    expect(isMoriTrayGlassSupported({ platform: "win32", macOSVersion: "26.0" })).toBe(false);
    expect(isMoriTrayGlassSupported({ platform: "linux", macOSVersion: "26.0" })).toBe(false);
  });
});

describe("glass constants", () => {
  test("match the macOS 26 / 28pt contract", () => {
    expect(MORI_TRAY_GLASS_MIN_MACOS_MAJOR).toBe(26);
    expect(MORI_TRAY_GLASS_CORNER_RADIUS).toBe(28);
  });
});
