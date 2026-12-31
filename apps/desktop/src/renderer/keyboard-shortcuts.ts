import { i18n } from "./i18n";
import { shortcutDisplayText } from "../shared/keyboard-shortcuts-i18n";
import { SHORTCUT_DEFINITIONS } from "../shared/keyboard-shortcuts";
import { useEffect, useSyncExternalStore } from "react";
import {
  defaultShortcutBindings,
  type KeyboardShortcutsSnapshot,
  matchesShortcut,
  type ShortcutBindings,
  type ShortcutKeyEvent,
} from "../shared/keyboard-shortcuts";

const platform = () => (typeof window === "undefined" ? undefined : window.eco?.platform) ?? "darwin";
interface KeyboardShortcutsView extends KeyboardShortcutsSnapshot {
  loaded: boolean;
  error?: string;
}
let snapshot: KeyboardShortcutsView = { bindings: defaultShortcutBindings(platform()), loaded: false };
const listeners = new Set<() => void>();
let subscribers = 0;
let unsubscribe: (() => void) | undefined;
function update(next: KeyboardShortcutsSnapshot) {
  snapshot = { ...next, loaded: true };
  listeners.forEach((listener) => {
    listener();
  });
}
export function shortcutMatches(event: ShortcutKeyEvent, id: string): boolean {
  return matchesShortcut(event, id, snapshot.bindings, platform());
}
export function useKeyboardShortcuts() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot,
  );
  useEffect(() => {
    subscribers++;
    if (subscribers === 1 && window.eco) {
      unsubscribe = window.eco.onKeyboardShortcutsChanged(update);
      void window.eco
        .getKeyboardShortcuts()
        .then(update)
        .catch((error) => {
          snapshot = {
            ...snapshot,
            loaded: false,
            error: error instanceof Error ? error.message : String(error),
          };
          listeners.forEach((listener) => {
            listener();
          });
        });
    }
    return () => {
      if (--subscribers === 0) {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    };
  }, []);
  return current;
}
export async function saveKeyboardShortcuts(bindings: ShortcutBindings) {
  if (!window.eco) throw new Error("桌面快捷键服务未连接，请重启应用。");
  const saved = await window.eco.saveKeyboardShortcuts(bindings);
  update(saved);
  return saved;
}

/** Electron serializes main-process validation errors as strings. Translate
 * only the exact application-owned messages, not arbitrary upstream text. */
export function localizedShortcutError(error:unknown):string {
  const raw=error instanceof Error?error.message:String(error);
  const message=raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"");
  switch(message){
    case "快捷键修饰键无效。":return i18n.t("moriUi.keyboardShortcutsSettings.invalidModifier");
    case "请按下有效的快捷键。":return i18n.t("moriUi.keyboardShortcutsSettings.invalidKey");
    case "快捷键配置无效。":return i18n.t("moriUi.keyboardShortcutsSettings.invalidConfiguration");
    case "应用快捷键需要搭配修饰键，或使用 F1–F24。":return i18n.t("moriUi.keyboardShortcutsSettings.requiresModifier");
    case "桌面快捷键服务未连接，请重启应用。":return i18n.t("moriUi.keyboardShortcutsSettings.serviceUnavailable");
  }
  const conflict=/^与「(.+)」的快捷键冲突。$/.exec(message);
  if(conflict){
    const def=SHORTCUT_DEFINITIONS.find(d=>d.label===conflict[1]);
    return i18n.t("moriUi.keyboardShortcutsSettings.conflictWith",{label:def?shortcutDisplayText(def.id,i18n.language).label:conflict[1]});
  }
  const config=/^快捷键 (.+) 配置无效。$/.exec(message);
  if(config)return i18n.t("moriUi.keyboardShortcutsSettings.invalidBinding",{label:shortcutDisplayText(config[1]!,i18n.language).label});
  return raw;
}
