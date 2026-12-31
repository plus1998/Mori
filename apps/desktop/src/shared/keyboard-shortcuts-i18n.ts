import {SHORTCUT_DEFINITIONS} from "./keyboard-shortcuts";

/** Display copy is deliberately independent from accelerator identity and
 * validation. Existing persisted IDs and platform key combinations stay stable. */
const english: Record<string, readonly [string,string]> = {
  "new-chat": ["New conversation", "Start a new conversation in the current project"],
  "open-folder": ["Open project", "Choose and open a project folder"],
  "open-mori": ["Open Mori", "Switch to the Mori assistant conversation"],
  "open-scheduling": ["Scheduled tasks", "Open scheduled tasks"],
  "open-image-library": ["Image library", "Open the image library"],
  "open-todos": ["To-dos", "Open the to-do list"],
  "open-codex-quota-pool": ["Quota pool", "View selected accounts’ quota and switch the current conversation’s account"],
  "open-search": ["Search", "Search projects and conversations"],
  "open-settings": ["Settings", "Open application settings"],
  "toggle-sidebar": ["Toggle sidebar", "Expand or collapse the sidebar"],
  "toggle-bottom-panel": ["Toggle terminal", "Expand or collapse the current project’s terminal"],
  "toggle-work-panel": ["Toggle workspace panel", "Expand or collapse the workspace panel"],
  "toggle-review-panel": ["Toggle task panel", "Expand or collapse the task panel"],
  "toggle-file-tree": ["Toggle file tree", "Open or collapse the project file tree"],
  "toggle-browser": ["Toggle browser", "Open or collapse the built-in browser"],
  "check-for-updates": ["Check for updates", "Check for a new version of Mori"],
  "toggle-prevent-auto-lock": ["Toggle prevent auto-lock", "Turn automatic lock prevention on or off"],
  "toggle-display-dimming": ["Toggle display dimming", "Dim the display or restore its original brightness"],
  "mori-floating": ["Show Mori", "Global shortcut; show the floating conversation when Mori is enabled"],
  "restore-display": ["Restore display brightness", "Global shortcut; restore brightness when the display is dimmed"],
  "composer-send": ["Send message", "Send from the composer; while running, add the message using the current delivery mode"],
  "composer-newline": ["Insert newline", "Insert a newline in the conversation composer"],
  "composer-opposite": ["Send with alternate delivery mode", "While running, add the message using the other mode: queue or steer"],
  "git-commit": ["Commit changes", "Commit the current changes in the Git commit window"],
  "todo-save": ["Save to-do", "Save the contents of the to-do input"],
  "file-save": ["Save file", "Save a file in the project file editor"],
  "terminal-copy": ["Copy terminal selection", "Additional terminal copy shortcut; Ctrl+C still interrupts when no text is selected"],
  "model-save": ["Save model configuration", "Save changes in the model configuration window"],
  "message-save": ["Save message edit", "Submit changes to a historical message"],
};
export type ShortcutDisplayText = {label:string;description:string};
export function shortcutDisplayText(id:string, locale:string):ShortcutDisplayText {
  const definition=SHORTCUT_DEFINITIONS.find(d=>d.id===id);
  const translation=english[id];
  if(locale==="en-US"&&translation)return {label:translation[0],description:translation[1]};
  return {label:definition?.label??id,description:definition?.description??""};
}
/** The map keys are audited against the complete shared definition catalogue. */
export const translatedShortcutIds = Object.keys(english);
