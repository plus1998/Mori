import { UserFacingErrorText } from "../UserFacingErrorText";
import { Loader2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { AccountBrowserProvider } from "../../shared/ipc";

export function ClearAccountBrowserCacheDialog({ provider, account, onClose, onCleared }: {
  provider: AccountBrowserProvider;
  account: { id: string; name: string };
  onClose: () => void;
  onCleared?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function clear() {
    setBusy(true);
    setError("");
    try {
      await window.eco!.clearAccountBrowserCache(provider, account.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
      return;
    }
    onCleared?.(account.id);
    onClose();
  }

  return createPortal(
    <dialog ref={dialog} className="codex-catalog-dialog account-browser-cache-dialog"
      aria-labelledby={titleId} aria-describedby={descriptionId}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <header className="settings-modal-header">
        <h2 className="settings-modal-title" id={titleId}>{t("settings.openaiAccounts.clearBrowserCache")}</h2>
      </header>
      <div className="settings-modal-body">
        <p id={descriptionId}>{t("settings.openaiAccounts.clearBrowserCacheConfirm", { name: account.name })}</p>
        {error && <div className="codex-account-sync-error" role="alert"><UserFacingErrorText error={error} /></div>}
      </div>
      <footer className="settings-modal-footer">
        <button type="button" className="settings-modal-cancel" disabled={busy} onClick={onClose} autoFocus>{t("common.cancel")}</button>
        <button type="button" className="plan-button primary" disabled={busy} onClick={() => void clear()}>
          {busy && <Loader2 size={14} className="mcp-spin" />}
          {t("common.confirm")}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
