import { Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CustomSelect } from "./CustomSelect";
import "./openai-account-cards.css";

export interface AccountListFilterOption<Value extends string> {
  value: Value;
  label: string;
  count: number;
}

export function AccountListFilterControls<Value extends string>({
  value,
  options,
  onChange,
  search,
  onSearchChange,
}: {
  value: Value;
  options: readonly AccountListFilterOption<Value>[];
  onChange: (value: Value) => void;
  search: string;
  onSearchChange: (search: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="codex-account-controls account-list-filter-controls">
      <CustomSelect
        className="mcp-field-input account-list-status-filter"
        aria-label={t("settings.openaiAccounts.filterAria")}
        placement="auto"
        menuMinWidth={196}
        value={value}
        onValueChange={(selected) => {
          const option = options.find(({ value }) => value === selected);
          if (option) onChange(option.value);
        }}
      >
        {options.map(({ value, label, count }) => (
          <option key={value} value={value}>{label} · {count}</option>
        ))}
      </CustomSelect>
      <div className="codex-accounts-search">
        <Search size={14} className="search-input-icon" aria-hidden="true" />
        <input
          className="mcp-field-input search-input"
          type="text"
          value={search}
          placeholder={t("settings.openaiAccounts.searchPlaceholder")}
          aria-label={t("settings.openaiAccounts.searchAria")}
          onChange={(event) => onSearchChange(event.target.value)}
        />
        {search ? (
          <button type="button" className="search-input-clear" aria-label={t("common.clearSearch")} onClick={() => onSearchChange("")}>
            <X size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
