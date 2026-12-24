import { SettingsButton } from "./SettingsControls";
import "./account-scope-picker.css";

export interface AccountScopeOption {
  id: string;
  label: string;
  available: boolean;
}

export interface AccountScopePickerProps {
  /** Undefined while accounts are still loading. */
  accounts: ReadonlyArray<AccountScopeOption> | undefined;
  selectedIds: readonly string[];
  onChange: (nextIds: string[]) => void;
  disabled?: boolean;
  /** Optional header text rendered above the grid (alongside the clear button). */
  headerLabel?: string;
  /** Accessible group label for the checkbox grid. */
  ariaLabel?: string;
  clearLabel: string;
  emptyText: string;
  loadingText?: string;
  unavailableLabel: string;
}

/**
 * Shared whitelist account-scope selector used across Recommended Accounts
 * (Assistant / Operator) and Multi-Agents auto-select members.
 * Leaving every account unchecked means "all available accounts".
 */
export function AccountScopePicker({
  accounts,
  selectedIds,
  onChange,
  disabled = false,
  headerLabel,
  ariaLabel,
  clearLabel,
  emptyText,
  loadingText = "Loading...",
  unavailableLabel,
}: AccountScopePickerProps) {
  if (!accounts) {
    return <span className="mori-account-scope-empty">{loadingText}</span>;
  }

  const knownIds = new Set(accounts.map((account) => account.id));
  const missingSelected: AccountScopeOption[] = selectedIds
    .filter((id) => !knownIds.has(id))
    .map((id) => ({ id, label: id, available: false }));

  const items = [...accounts, ...missingSelected].sort(
    (a, b) => Number(b.available) - Number(a.available),
  );

  const emit = (next: string[]) => {
    onChange([...new Set(next)]);
  };

  return (
    <div className="mori-account-scope">
      {(headerLabel || selectedIds.length > 0) && (
        <div
          className={`mori-account-scope-head${headerLabel ? "" : " is-actions-only"}`}
        >
          {headerLabel ? <span>{headerLabel}</span> : null}
          {selectedIds.length > 0 ? (
            <SettingsButton
              type="button"
              variant="ghost"
              disabled={disabled}
              onClick={() => emit([])}
            >
              {clearLabel}
            </SettingsButton>
          ) : null}
        </div>
      )}
      {items.length === 0 ? (
        <span className="mori-account-scope-empty">{emptyText}</span>
      ) : (
        <div
          className="mori-account-scope-grid"
          role="group"
          aria-label={ariaLabel ?? headerLabel}
        >
          {items.map((account) => {
            const checked = selectedIds.includes(account.id);
            return (
              <label
                key={account.id}
                title={account.label}
                className={`mori-account-scope-item${checked ? " is-checked" : ""}${!account.available ? " is-unavailable" : ""}`}
              >
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={checked}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? [...selectedIds, account.id]
                      : selectedIds.filter((id) => id !== account.id);
                    emit(next);
                  }}
                />
                <span className="mori-account-scope-label">{account.label}</span>
                {!account.available ? (
                  <span className="mori-account-scope-badge">{unavailableLabel}</span>
                ) : null}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
