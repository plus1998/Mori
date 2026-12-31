/* Hidden, real Electron window, real bundled production preload + actual Composer.
 * No installed apps, profiles, network, or credentials are used. */
const { app, BrowserWindow, ipcMain, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const root = process.env.MORI_ERROR_SMOKE_ROOT;
assert(root && fs.existsSync(path.join(root, "profile")));
app.setPath("userData", path.join(root, "profile"));
app.setPath("sessionData", path.join(root, "profile"));
app.setPath("home", path.join(root, "home"));
app.setPath("logs", path.join(root, "logs"));
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("use-mock-keychain");
let requests = 0;
let unexpectedNetwork = 0;
const successCatalog = { models: [{ modelId: "fixture-catalog-model", displayName: "Fixture catalog model", reasoningEfforts: ["low"], hidden: false, origin: "remote" }], status: { fetchedAt: Date.now(), sourceUrl: "https://fixture.invalid", remoteCount: 1, manualCount: 0, pricingSourceUrl: "" } };
const initialCatalog = { models: [], status: { sourceUrl: "", remoteCount: 0, manualCount: 0, pricingSourceUrl: "" } };
const get = "codex-model-catalog:get";
const refresh ="codex-model-catalog:refresh";
(async () => {
  await app.whenReady();
  if (process.platform === "darwin") app.setActivationPolicy("accessory");
  session.defaultSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (_details, callback) => {
    unexpectedNetwork++;
    callback({ cancel: true });
  });
  ipcMain.on("app:screen-recording-app-label", event => { event.returnValue = "Mori Error Fixture"; });
  ipcMain.handle("openai-accounts:list", () => [{ id: "fixture-account", name: "Fixture account", isLoggedIn: true }]);
  ipcMain.handle("openai-accounts:query-quota", () => ({ planType: "fixture", email: "fixture@example.invalid", rateLimit: { allowed: true, limitReached: false, primaryWindow: null, secondaryWindow: null }, fetchedAt: Date.now() }));
  ipcMain.handle("git:list-commit-model-options", () => ({ options: [] }));
  ipcMain.handle(get, () => initialCatalog);
  ipcMain.handle(refresh, () => {
    requests++;
    if (requests === 1) {
      // Same real IPC rejection envelope as screenshot; no network needed.
      throw Error("net::ERR_PROXY_CONNECTION_FAILED https://alice:fixtureSecret@example.invalid/tokenFixture?key=fixtureSecret2");
    }
    return successCatalog;
  });
  const win = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: {
    preload: path.join(root, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false,
  }});
  win.webContents.on("did-fail-load", (_event, code, message, url, isMainFrame) => {
    if (isMainFrame) console.error("fixture load failed", code, message, url);
  });
  const evalJS = expression => win.webContents.executeJavaScript(expression);
  async function wait(expression, label) {
    for (let n = 0; n < 160; n++) {
      if (await evalJS(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error("Timed out: " + label + "\n" + await evalJS("document.body.innerText"));
  }
  await win.loadFile(path.join(root, "index.html"));
  await wait("!!document.querySelector('.composer-model-trigger')", "real picker");
  await evalJS("document.querySelector('.composer-model-trigger').click()");
  const errorSelector = ".composer-main-model-picker-error";
  await wait(`document.querySelector('${errorSelector}')?.innerText.includes('无法连接代理')`, "Chinese proxy alert");
  assert.equal(requests, 1);
  const closed = await evalJS(`({visible:document.querySelector('${errorSelector}').innerText,html:document.querySelector('${errorSelector}').outerHTML, open:document.querySelector('${errorSelector} details').open})`);
  assert.equal(closed.open, false);
  assert(!closed.visible.includes("ERR_PROXY_CONNECTION_FAILED"));
  assert(!closed.html.includes("fixtureSecret"));
  assert(!closed.html.includes("tokenFixture"));
  assert(!closed.html.includes("Error invoking remote method"));
  await evalJS(`document.querySelector('${errorSelector} details summary').click()`);
  assert(await evalJS(`document.querySelector('${errorSelector}').innerText.includes('ERR_PROXY_CONNECTION_FAILED')`));
  await evalJS(`document.querySelector('${errorSelector} details summary').click()`);
  // Locale change with the existing error in state, no second request.
  await evalJS("document.querySelector('#en').click()");
  await wait(`document.querySelector('${errorSelector}')?.innerText.includes("Can't connect to the proxy")`, "English proxy alert");
  assert.equal(requests, 1);
  assert.equal(await evalJS("document.querySelector('#selection').innerText"), "");
  // Actual model catalog refresh button: retry returns only the fixture data.
  await wait("!!document.querySelector('.composer-main-model-picker-model-heading button:not(:disabled)')", "refresh button");
  await evalJS("document.querySelector('.composer-main-model-picker-model-heading button').click()");
  await wait(`!document.querySelector('${errorSelector}') && document.body.innerText.includes('Fixture catalog model')`, "successful actual retry");
  assert.equal(requests, 2);
  assert.equal(await evalJS("document.querySelector('#selection').innerText"), "");
  assert.equal(win.isVisible(), false);
  assert.equal(unexpectedNetwork, 0);
  console.log(JSON.stringify({ pass: true, visible: false, refreshRequests: requests, unexpectedNetwork, zh: closed.visible, en: "Can't connect to the proxy", checked: ["real IPC rejection", "collapsed details", "redaction", "live locale switch", "retry", "existing selection unchanged"] }));
  win.destroy();
  app.exit(0);
})().catch(error => { console.error(error); app.exit(1); });
