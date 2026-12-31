import { afterEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { FIRST_RUN_STATE_FILE, FirstRunStore, registerFirstRunHandlers } from "../src/main/first-run-store";
import { FIRST_RUN_CHANNELS, type FirstRunState } from "../src/shared/first-run";
import { AssistantRegistry } from "../src/main/assistant-registry";
import { MoriAssistantStore } from "../src/main/mori-assistant-store";
import { DEFAULT_MORI_ASSISTANT_SETTINGS } from "../src/shared/mori-assistant";
import { PERSONAL_ASSISTANT_ID } from "../src/shared/mori-assistants";

const roots: string[] = [];
function root(): string {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "mori-first-run-"));
  roots.push(data); return data;
}
afterEach(() => { for (const data of roots.splice(0)) fs.rmSync(data, { recursive: true, force: true }); });
const pending = { software: "pending", assistant: "pending" };
const existing = { software: "existing", assistant: "existing" };

test("true first install survives app-store creation and independently persists complete/skip across cold restart", () => {
  const dataDir = root();
  // Chromium can create these before the app initializes; they are not evidence of prior use.
  fs.mkdirSync(path.join(dataDir, "Local Storage"));
  fs.writeFileSync(path.join(dataDir, "Preferences"), "{}");
  let state = new FirstRunStore(dataDir);
  expect(state.get()).toEqual(pending);
  expect(state.initialPersonalName).toBe("Bud");
  expect(fs.statSync(state.filePath).mode & 0o777).toBe(0o600);
  const db = new DatabaseSync(path.join(dataDir, "eco-coding.sqlite"));
  db.exec("CREATE TABLE fake_application_history (text TEXT); INSERT INTO fake_application_history VALUES ('fixture user message')");
  db.close();
  // A crash/close before completion does not become a false upgrade on restart.
  state = new FirstRunStore(dataDir);
  expect(state.get()).toEqual(pending);
  expect(state.finish("software", "skipped")).toEqual({ software: "skipped", assistant: "pending" });
  state = new FirstRunStore(dataDir);
  expect(state.get()).toEqual({ software: "skipped", assistant: "pending" });
  expect(state.finish("assistant", "completed")).toEqual({ software: "skipped", assistant: "completed" });
  state = new FirstRunStore(dataDir);
  expect(state.get()).toEqual({ software: "skipped", assistant: "completed" });
  expect(state.finish("software", "completed")).toEqual(state.get());
  expect(state.finish("assistant", "skipped")).toEqual(state.get());
  expect(fs.readdirSync(dataDir).filter(name => name.endsWith(".tmp"))).toEqual([]);
  const dbAfter = new DatabaseSync(path.join(dataDir, "eco-coding.sqlite"), { readOnly: true });
  expect(dbAfter.prepare("SELECT text FROM fake_application_history").get()).toEqual({ text: "fixture user message" }); dbAfter.close();
});

test("software completion does not mark the optional assistant flow, or enable any service",()=>{
  const dataDir = root();
  const state = new FirstRunStore(dataDir);
  expect(state.finish("software", "completed")).toEqual({ software: "completed", assistant: "pending" });
  expect(fs.readdirSync(dataDir)).toEqual([FIRST_RUN_STATE_FILE]);
  expect(new FirstRunStore(dataDir).finish("assistant", "skipped")).toEqual({ software: "completed", assistant: "skipped" });
});

test("legacy installation evidence counts even without a connected account or populated DB", () => {
  for (const marker of ["eco-coding.sqlite", "eco-coding.sqlite-wal", "window-state.json", "keyboard-shortcuts.json", "mori-assistant.json", "mori-assistants.json", "mori-personal.sqlite", "mori-operator.sqlite", "mori-wechat.json", "operator-knowledge", "assistants"]) {
    const dataDir = root();
    fs.writeFileSync(path.join(dataDir, marker), "legacy bytes, even no configured model");
    const state = new FirstRunStore(dataDir);
    expect(state.get()).toEqual(existing);
    expect(state.initialPersonalName).toBeUndefined();
    expect(state.finish("software", "completed")).toEqual(existing);
    expect(state.finish("assistant", "skipped")).toEqual(existing);
    expect(fs.readFileSync(path.join(dataDir, marker), "utf8")).toBe("legacy bytes, even no configured model");
    expect(new FirstRunStore(dataDir).get()).toEqual(existing);
  }
});

test("corrupt/newer/legacy-inconsistent guide marker is preserved and conservatively suppresses automatic onboarding",()=>{
  for (const bytes of ["{broken", JSON.stringify({version:2,installation:"fresh",software:"pending",assistant:"pending"}), JSON.stringify({version:1,installation:"existing",software:"pending",assistant:"existing"})]) {
    const dataDir = root(); const file = path.join(dataDir,FIRST_RUN_STATE_FILE);
    fs.writeFileSync(file, bytes);
    const state = new FirstRunStore(dataDir);
    expect(state.get()).toEqual(existing); expect(state.initialPersonalName).toBeUndefined();
    expect(state.finish("assistant","skipped")).toEqual(existing);
    expect(fs.readFileSync(file,"utf8")).toBe(bytes);
  }
  const dataDir = root(); const target = path.join(dataDir,"target");
  fs.writeFileSync(target, JSON.stringify({version:1,installation:"fresh",software:"pending",assistant:"pending"}));
  fs.symlinkSync(target,path.join(dataDir,FIRST_RUN_STATE_FILE));
  expect(new FirstRunStore(dataDir).get()).toEqual(existing);
  expect(fs.lstatSync(path.join(dataDir,FIRST_RUN_STATE_FILE)).isSymbolicLink()).toBeTrue();
});

test("failure of atomic terminal write does not claim a completed or skipped result",()=>{
  const dataDir = root(); const state = new FirstRunStore(dataDir);
  const old = fs.readFileSync(state.filePath);
  fs.renameSync(state.filePath,state.filePath+".backup"); fs.mkdirSync(state.filePath);
  expect(()=>state.finish("assistant","completed")).toThrow();
  expect(state.get()).toEqual(pending);
  expect(fs.readFileSync(state.filePath+".backup").equals(old)).toBeTrue();
  expect(fs.readdirSync(dataDir).filter(name=>name.endsWith(".tmp"))).toEqual([]);
});

test("fresh Bud defaults are applied only to a new registry and never rewrite existing personal/work identity or settings",async()=>{
  const dataDir=root(); let state=new FirstRunStore(dataDir);
  const workspace=path.join(dataDir,"workspace");
  let reg=new AssistantRegistry({dataDir,personalWorkspaceDir:workspace,initialPersonalName:state.initialPersonalName!});
  reg.initialize(); expect(reg.get(PERSONAL_ASSISTANT_ID)?.name).toBe("Bud");
  const work=reg.createWorkAssistant({name:"原工作助理",roleTitle:"原职责",description:"原业务范围"});
  reg.updateMeta({assistantId:PERSONAL_ASSISTANT_ID,name:"原主人改名",roleTitle:"我的角色",description:"现有许可"});
  const personalPath=reg.resolvePaths(PERSONAL_ASSISTANT_ID).stateFilePath;
  const assistant = new MoriAssistantStore(personalPath,{...DEFAULT_MORI_ASSISTANT_SETTINGS,name:"Bud"});
  expect(assistant.state.settings.enabled).toBeFalse(); expect(assistant.state.settings.wechatEnabled).toBeFalse();
  assistant.state.settings.name="原主人改名";
  assistant.state.settings.projectScopeMode="allowlist";
  assistant.state.settings.computerUseEnabled=false; await assistant.save();
  state=new FirstRunStore(dataDir);
  reg=new AssistantRegistry({dataDir,personalWorkspaceDir:workspace,initialPersonalName:state.initialPersonalName!}); reg.initialize();
  expect(reg.get(PERSONAL_ASSISTANT_ID)?.name).toBe("原主人改名");
  expect(reg.get(work.id)).toEqual(work);
  const restored=new MoriAssistantStore(personalPath,{...DEFAULT_MORI_ASSISTANT_SETTINGS,name:"Bud"}); await restored.load();
  expect(restored.state.settings.name).toBe("原主人改名");
  expect(restored.state.settings.projectScopeMode).toBe("allowlist");
  expect(restored.state.settings.computerUseEnabled).toBeFalse();
  // A previous installation without our marker must not acquire a fresh name.
  const legacyDir=root(); const legacy=new AssistantRegistry({dataDir:legacyDir,personalWorkspaceDir:path.join(legacyDir,"ws")});
  legacy.initialize(); expect(legacy.get(PERSONAL_ASSISTANT_ID)?.name).toBe("Mori");
  const upgraded=new FirstRunStore(legacyDir); expect(upgraded.initialPersonalName).toBeUndefined();
  expect(new FirstRunStore(legacyDir).get()).toEqual(existing);
});

test("first-run IPC rejects non-owner frame and invalid transitions, stores only explicit terminal outcomes",()=>{
  const dataDir=root(); const state=new FirstRunStore(dataDir);
  const handlers=new Map<string,(event:unknown,...args:unknown[])=>FirstRunState>();
  const owner={owner:true};
  registerFirstRunHandlers((channel,handler)=>handlers.set(channel,handler),()=>state,event=>event===owner);
  expect([...handlers.keys()]).toEqual([FIRST_RUN_CHANNELS.get,FIRST_RUN_CHANNELS.finish]);
  expect(()=>handlers.get(FIRST_RUN_CHANNELS.get)!({owner:true})).toThrow("main desktop window");
  expect(()=>handlers.get(FIRST_RUN_CHANNELS.finish)!({tray:true},"software","completed")).toThrow("main desktop window");
  expect(()=>handlers.get(FIRST_RUN_CHANNELS.finish)!(owner,"work","completed")).toThrow("Invalid first-run transition");
  expect(()=>handlers.get(FIRST_RUN_CHANNELS.finish)!(owner,"assistant","pending")).toThrow("Invalid first-run transition");
  expect(handlers.get(FIRST_RUN_CHANNELS.get)!(owner)).toEqual(pending);
  expect(handlers.get(FIRST_RUN_CHANNELS.finish)!(owner,"assistant","skipped")).toEqual({software:"pending",assistant:"skipped"});
  expect(new FirstRunStore(dataDir).get()).toEqual({software:"pending",assistant:"skipped"});
});
