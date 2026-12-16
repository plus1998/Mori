import { ChevronLeft, Search, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface SettingsNavSection<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
  keywords?: readonly string[];
}

export interface SettingsNavGroup<Id extends string> {
  label?: string;
  sections: readonly SettingsNavSection<Id>[];
}

export function SettingsSidebarNavigation<Id extends string>({
  groups,
  active,
  search,
  onSearch,
  onSelect,
  onClose,
  renderIcon,
}: {
  groups: readonly SettingsNavGroup<Id>[];
  active: Id;
  search: string;
  onSearch: (query: string) => void;
  onSelect: (id: Id, query: string) => void;
  onClose: () => void;
  renderIcon?: (section: SettingsNavSection<Id>) => ReactNode;
}) {
  const { t } = useTranslation();
  const query = search.trim().toLowerCase();
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      sections: group.sections.filter(
        (section) =>
          !query ||
          section.label.toLowerCase().includes(query) ||
          group.label?.toLowerCase().includes(query) ||
          section.keywords?.some((keyword) => keyword.toLowerCase().includes(query)),
      ),
    }))
    .filter((group) => group.sections.length > 0);

  return (
    <aside className="settings-nav">
      <button type="button" className="settings-nav-back" onClick={onClose}>
        <ChevronLeft size={18} aria-hidden />
        {t("settings.back")}
      </button>
      <div className="settings-nav-search">
        <Search size={15} className="settings-nav-search-icon" aria-hidden />
        <input
          type="search"
          className="settings-nav-search-input"
          value={search}
          placeholder={t("settings.searchPlaceholder")}
          aria-label={t("settings.search")}
          onChange={(event) => onSearch(event.target.value)}
          onKeyDown={(event) => {
            if (!query || event.key !== "Enter" || event.nativeEvent.isComposing) return;
            const candidates = visibleGroups.flatMap((group) => group.sections);
            const target =
              candidates.find((section) => section.label.toLowerCase() === query) ??
              (candidates.length === 1 ? candidates[0] : undefined);
            if (target) {
              event.preventDefault();
              onSelect(target.id, search);
            }
          }}
        />
      </div>
      <nav className="settings-nav-groups" aria-label={t("settings.categories")}>
        {visibleGroups.map((group) => (
          <div key={group.label ?? group.sections[0]?.id} className="settings-nav-group">
            {group.label && <span className="settings-nav-group-label">{group.label}</span>}
            {group.sections.map((section) => {
              const Icon = section.icon;
              const isActive = active === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  className={isActive ? "settings-nav-item active" : "settings-nav-item"}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSelect(section.id, search)}
                >
                  {renderIcon?.(section) ?? <Icon size={16} aria-hidden />}
                  {section.label}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
