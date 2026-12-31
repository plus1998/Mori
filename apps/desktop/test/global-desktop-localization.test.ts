import {expect,test} from "bun:test";
import {SHORTCUT_DEFINITIONS,defaultShortcutBindings} from "../src/shared/keyboard-shortcuts";
import {shortcutDisplayText,translatedShortcutIds} from "../src/shared/keyboard-shortcuts-i18n";
import {desktopGlobalTranslations} from "../src/shared/desktop-global-i18n";
import {i18nCatalogs} from "../src/shared/i18n-catalogs";
import {moriScheduledActionLabel} from "../src/shared/mori-scheduled-action";
import {localizedShortcutError} from "../src/renderer/keyboard-shortcuts";
import {i18n} from "../src/renderer/i18n";

test("every shared shortcut has genuine English and Simplified Chinese text without changing its id or default",()=>{
  expect(translatedShortcutIds.sort()).toEqual(SHORTCUT_DEFINITIONS.map(d=>d.id).sort());
  for(const d of SHORTCUT_DEFINITIONS){
    expect(shortcutDisplayText(d.id,"zh-CN")).toEqual({label:d.label,description:d.description});
    const english=shortcutDisplayText(d.id,"en-US");
    expect(english.label).not.toMatch(/[\u3400-\u9fff]/);
    expect(english.description).not.toMatch(/[\u3400-\u9fff]/);
  }
  expect(defaultShortcutBindings("darwin")["new-chat"]).toEqual(["CommandOrControl+N"]);
  expect(defaultShortcutBindings("win32")["mori-floating"]).toEqual(["CommandOrControl+Shift+M"]);
});
test("localized validation and dynamic accessibility labels use the actual target shortcut and preserve raw errors",async()=>{
  const previous=i18n.language;
  try{
    await i18n.changeLanguage("en-US");
    expect(localizedShortcutError(new Error("与「定时任务」的快捷键冲突。"))).toBe("Conflicts with the shortcut for “Scheduled tasks”.");
    expect(localizedShortcutError("Error invoking remote method 'keyboard-shortcuts:save': Error: 快捷键配置无效。")).toBe("Invalid shortcut configuration.");
    expect(localizedShortcutError("provider diagnostic")).toBe("provider diagnostic");
    expect(i18n.t("moriUi.keyboardShortcutsSettings.editShortcut",{label:"New conversation",key:"⌘N"})).toBe("Edit New conversation shortcut ⌘N");
    await i18n.changeLanguage("zh-CN");
    expect(localizedShortcutError("与「定时任务」的快捷键冲突。")).toBe("与「定时任务」的快捷键冲突。");
    expect(i18n.t("moriUi.keyboardShortcutsSettings.editShortcut",{label:"新对话",key:"⌘N"})).toBe("修改新对话快捷键 ⌘N");
  }finally{await i18n.changeLanguage(previous);}
});
test("additional global strings are present in both catalogues, preserve interpolation, and keep known schedule types",()=>{
  const zh=desktopGlobalTranslations["zh-CN"],en=desktopGlobalTranslations["en-US"];
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  for(const [key,value] of Object.entries(en)){
    expect(value).not.toMatch(/[\u3400-\u9fff]/);
    expect(i18nCatalogs["en-US"].translation[key as keyof typeof en]).toBe(value);
    expect((value.match(/\{\{\w+\}\}/g)??[]).sort()).toEqual((zh[key as keyof typeof zh].match(/\{\{\w+\}\}/g)??[]).sort());
  }
  expect(moriScheduledActionLabel({type:"check_task",taskThreadId:"fixture"},"zh-CN")).toBe("检查任务");
  expect(moriScheduledActionLabel({type:"check_task",taskThreadId:"fixture"},"en-US")).toBe("Check task");
});
