import { formatUserFacingError } from "./user-facing-error";
import { Share2, ArrowDown, ArrowUp, ClipboardList, Clock3, FolderOpen, Gauge, Images, MessageCirclePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";

export const sidebarTools = {
  "new-chat": { label: "nav.newThread", icon: MessageCirclePlus },
  "open-folder": { label: "nav.openProject", icon: FolderOpen },
  "open-scheduling": { label: "scheduling.title", icon: Clock3 },
  "open-todos": { label: "todos.title", icon: ClipboardList },
  "open-image-library": { label: "imageLibrary.title", icon: Images },
  "open-file-shares": { label: "fileShare.title", icon: Share2 },
  "open-codex-quota-pool": { label: "codexQuotaPool.title", icon: Gauge },
} as const;

export type SidebarToolId = keyof typeof sidebarTools;
export type SidebarToolPreference = { id: SidebarToolId; visible: boolean };
export const sidebarToolsStorageKey = "eco.sidebar-tools.v1";
export const sidebarPinnedToolCount = 3;
const defaultSidebarTools = (Object.keys(sidebarTools) as SidebarToolId[]).map((id) => ({ id, visible: true }));

function readSidebarTools(): SidebarToolPreference[] {
  const raw = window.localStorage.getItem(sidebarToolsStorageKey);
  if (raw === null) return defaultSidebarTools;
  const stored: unknown = JSON.parse(raw);
  if (!Array.isArray(stored)) throw new Error("Invalid sidebar tools preferences");

  const remaining = new Map(defaultSidebarTools.map((item) => [item.id, item]));
  const items: SidebarToolPreference[] = [];
  for (const entry of stored) {
    if (entry && typeof entry.visible === "boolean" && remaining.delete(entry.id)) {
      items.push({ id: entry.id, visible: entry.visible });
    }
  }
  // Earlier preferences only included the entries under More tools.
  const missingPinnedTools = defaultSidebarTools.slice(0, sidebarPinnedToolCount)
    .filter((item) => remaining.delete(item.id));
  return [...missingPinnedTools, ...items, ...remaining.values()];
}

export function loadSidebarTools(): { items: SidebarToolPreference[]; error?: string } {
  try {
    return { items: readSidebarTools() };
  } catch (error) {
    return { items: defaultSidebarTools, error: error instanceof Error ? error.message : String(error) };
  }
}

export function SidebarToolsSettingsPanel({ items, error, onChange }: {
  items: SidebarToolPreference[];
  error: string | undefined;
  onChange: (items: SidebarToolPreference[]) => void;
}) {
  const { t } = useTranslation();
  function move(from: number, to: number) {
    const next = [...items];
    const item = next[from];
    if (!item || !next[to]) return;
    next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  }

  return (
    <div className="settings-form-page">
      <header className="settings-page-header">
        <h1>{t("settings.sidebarTools")}</h1>
        <p>{t("settings.sidebarTools.description")}</p>
      </header>
      {error && <p role="alert">{t("settings.sidebarTools.storageError", { message: formatUserFacingError(error, { translate: t }) })}</p>}
      <section className="settings-section">
        <SettingsGroup>
          {items.map((item, index) => {
            const name = t(sidebarTools[item.id].label);
            const pinned = index < sidebarPinnedToolCount;
            const up = t("settings.sidebarTools.moveUp", { name });
            const down = t("settings.sidebarTools.moveDown", { name });
            return (
              <SettingsRow
                key={item.id}
                label={name}
                description={pinned ? t("settings.sidebarTools.pinned") : t("nav.moreTools")}
                control={() => (
                  <>
                    <button type="button" className="settings-icon-button" aria-label={up} title={up}
                      disabled={index === 0} onClick={() => move(index, index - 1)}>
                      <ArrowUp size={16} aria-hidden />
                    </button>
                    <button type="button" className="settings-icon-button" aria-label={down} title={down}
                      disabled={index === items.length - 1} onClick={() => move(index, index + 1)}>
                      <ArrowDown size={16} aria-hidden />
                    </button>
                    <Switch
                      aria-label={t("settings.sidebarTools.show", { name })}
                      checked={pinned || item.visible}
                      disabled={pinned}
                      onCheckedChange={(visible) => onChange(items.map((tool) =>
                        tool.id === item.id ? { ...tool, visible } : tool,
                      ))}
                    />
                  </>
                )}
              />
            );
          })}
        </SettingsGroup>
      </section>
    </div>
  );
}
