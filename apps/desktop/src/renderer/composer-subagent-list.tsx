import "./composer-subagent-list.css";
import { Search, X } from "lucide-react";
import { type KeyboardEvent, useRef } from "react";
import { useTranslation } from "react-i18next";

/** Disambiguate only collisions, without exposing template IDs or collapsing records. */
export function roleHints(
  roles: readonly { id: string; name: string; description?: string }[],
  builtIn: string,
) {
  const groups = new Map<string, typeof roles[number][]>();
  for (const role of roles) {
    const key = role.name.trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(role);
    groups.set(key, group);
  }
  const hints = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const details = group.map(r => r.id.startsWith("builtin.") ? builtIn : r.description?.trim() ?? "");
    group.forEach((r, i) => {
      const detail = details[i];
      hints.set(r.id, detail && details.indexOf(detail) === details.lastIndexOf(detail) ? detail : "#" + (i + 1));
    });
  }
  return hints;
}

export const ROLE_SEARCH_THRESHOLD = 8;

export function RoleSearch({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  return <div className="model-cascade-search composer-role-search">
    <Search size={13} aria-hidden />
    <input ref={ref} type="search" value={value} spellCheck={false} autoComplete="off"
      aria-label={t("subagentSettings.search")} placeholder={t("subagentSettings.search")}
      onChange={event => onChange(event.currentTarget.value)} />
    {value && <button type="button" className="model-cascade-search-clear" aria-label={t("common.clearSearch")}
      onClick={() => { onChange(""); ref.current?.focus(); }}>
      <X size={12} aria-hidden />
    </button>}
  </div>;
}

/** Arrow keys visit roles; Tab still reaches secondary model / action controls. */
export function moveRoleFocus(event: KeyboardEvent<HTMLElement>, list: HTMLElement, selector: string) {
  const fromInput = event.target instanceof HTMLInputElement;
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing ||
      (fromInput && ["Home", "End"].includes(event.key))) return;
  if (!["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.key) &&
      !(fromInput && event.key === "Enter")) return;
  event.preventDefault();
  event.stopPropagation();
  const rows = Array.from(list.querySelectorAll<HTMLElement>(selector));
  if (!rows.length) return;
  const index = rows.findIndex(row => row.contains(event.target as Node));
  const page = Math.max(1, Math.floor(list.clientHeight / (rows[0]?.offsetHeight || 32)));
  const target = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 :
    event.key === "PageDown" ? index + page : event.key === "PageUp" ? index - page :
    event.key === "ArrowUp" ? (index < 0 ? rows.length - 1 : index - 1) : index + 1;
  const row = rows[Math.max(0, Math.min(rows.length - 1, target))];
  if (!row) return;
  const control = row.matches("button") ? row : row.querySelector<HTMLElement>("button:not(:disabled)") ?? row;
  control.focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest", inline: "nearest" });
}
