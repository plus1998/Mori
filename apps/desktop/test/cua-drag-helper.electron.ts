import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, nativeImage, type WebContents } from "electron";
import {
  closeCuaDragHelperWindow,
  openCuaDragHelperWindow,
  primeCuaDragAsset,
  startCuaAppNativeDrag,
} from "../src/main/cua-drag-helper";
import { getCuaDriverInstallStatus } from "../src/main/cua-driver-install";

const fixture = process.env.MORI_CUA_DRAG_FIXTURE!;
app.setPath("userData", path.join(fixture, "profile"));
app.disableHardwareAcceleration();
app.setActivationPolicy("prohibited");

function makeBundle(name: string) {
  const bundle = path.join(fixture, name + ".app");
  const binary = path.join(bundle, "Contents", "MacOS", "cua-driver");
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  fs.writeFileSync(binary, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const info = path.join(bundle, "Contents", "Info.plist");
  fs.writeFileSync(
    info,
    [
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>',
      "<key>CFBundlePackageType</key><string>APPL</string>",
      "<key>CFBundleExecutable</key><string>cua-driver</string>",
      "</dict></plist>",
    ].join(""),
  );
  return { bundle, binary };
}

async function verify() {
  await app.whenReady();
  const primary = makeBundle("Primary");
  const fallback = makeBundle("Fallback");
  const requestedSizes: string[] = [];
  const realIcon = app.getFileIcon.bind(app);
  let nativeIconLoaded = false;
  app.getFileIcon = async (file, options) => {
    requestedSizes.push(options?.size ?? "missing");
    // Guard the old path before calling Electron; a regression should fail the test without a native trap.
    assert.equal(options?.size, "normal");
    if (file === fallback.bundle) throw new Error("test: icon provider rejected");
    const result = await realIcon(file, options);
    nativeIconLoaded = !result.isEmpty();
    return result;
  };

  process.env.MORI_CUA_DRIVER_PATH = primary.binary;
  assert.equal(getCuaDriverInstallStatus().installed, true);
  // The computer-use settings status command primes this exact asset when CuaDriver is installed.
  const asset = await primeCuaDragAsset();
  assert.equal(nativeIconLoaded, true);
  assert.equal(asset?.appBundlePath, primary.bundle);
  assert.deepEqual(asset?.dragIcon.getSize(), { width: 64, height: 64 });
  assert.deepEqual(nativeImage.createFromDataURL(asset!.iconDataUrl).getSize(), { width: 128, height: 128 });
  assert.equal(await primeCuaDragAsset(), asset);

  process.env.MORI_CUA_DRIVER_PATH = fallback.binary;
  const preloadPath = path.join(fixture, "preload.cjs");
  fs.writeFileSync(preloadPath, "");
  // Load the actual helper in an invisible fixture; do not start an OS drag or request permissions.
  BrowserWindow.prototype.show = () => {};
  // Match the installed client's regular activation policy, while keeping the
  // test window hidden. Creating the helper must not hide the entire Dock tile.
  app.setActivationPolicy("regular");
  assert.equal(app.dock?.isVisible(), true);
  assert.deepEqual(await openCuaDragHelperWindow({ preloadPath }), {
    opened: true,
    appBundlePath: fallback.bundle,
  });
  const helper = BrowserWindow.getAllWindows()[0]!;
  assert.equal(helper.isVisibleOnAllWorkspaces(), true);
  assert.equal(app.dock?.isVisible(), true);
  assert.ok(
    await helper.webContents.executeJavaScript("Boolean(document.querySelector('.app-icon')?.naturalWidth)"),
  );
  const drags: string[] = [];
  assert.equal(
    startCuaAppNativeDrag({
      startDrag(options) {
        drags.push(options.file ?? "");
        assert.equal(typeof options.icon === "string" || options.icon.isEmpty(), false);
      },
    } as WebContents),
    true,
  );
  assert.deepEqual(drags, [fallback.bundle]);
  assert.deepEqual(requestedSizes, ["normal", "normal"]);
  closeCuaDragHelperWindow();
  assert.equal(app.dock?.isVisible(), true);
  console.log("macOS CuaDriver settings, drag icon and Dock policy OK");
}

void verify().then(
  () => {
    closeCuaDragHelperWindow();
    app.exit(0);
  },
  (error) => {
    console.error(error);
    closeCuaDragHelperWindow();
    app.exit(1);
  },
);
