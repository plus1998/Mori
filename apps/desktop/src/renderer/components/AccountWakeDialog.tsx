import { formatUserFacingError } from "../user-facing-error";
import { Loader2, X, Zap } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CustomSelect } from "./CustomSelect";

export interface AccountWakeDialogStatus {
  phase: "waking" | "done" | "error";
  message: string;
  reply?: string;
}

export interface AccountWakeModelOption {
  modelId: string;
  displayName?: string | undefined;
}

export interface AccountWakeDialogProps {
  open: boolean;
  accountName: string;
  canWake: boolean;
  busy: boolean;
  wakeModel: string | null;
  wakeModelReady: boolean;
  wakeModelSaving: boolean;
  wakeModelError: string;
  wakeModels: readonly AccountWakeModelOption[];
  defaultWakeModel?: string | undefined;
  status?: AccountWakeDialogStatus | undefined;
  onModelChange: (modelId: string | null) => Promise<void> | void;
  onWake: () => Promise<void> | void;
  onClose: () => void;
}

export function AccountWakeDialog({
  open,
  accountName,
  canWake,
  busy,
  wakeModel,
  wakeModelReady,
  wakeModelSaving,
  wakeModelError,
  wakeModels,
  defaultWakeModel,
  status,
  onModelChange,
  onWake,
  onClose,
}: AccountWakeDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closingFromEffectRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closingFromEffectRef.current = false;
    if (!dialog.open) dialog.showModal();
    return () => {
      closingFromEffectRef.current = true;
      if (dialog.open) dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="codex-catalog-dialog codex-wake-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !wakeModelSaving) onClose();
      }}
      onClose={() => {
        if (!closingFromEffectRef.current) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget || busy || wakeModelSaving) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (
          box.width === 0 ||
          box.height === 0 ||
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        ) {
          onClose();
        }
      }}
    >
      <header className="settings-modal-header">
        <h2 className="settings-modal-title" id={titleId}>
          {t("settings.openaiAccounts.wake")}
        </h2>
        <button
          type="button"
          className="mcp-icon-button"
          aria-label={t("common.close")}
          disabled={busy || wakeModelSaving}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="settings-modal-body codex-wake-model-setting">
        <div className="codex-wake-account-name">{accountName}</div>
        <label className="mcp-field">
          <span className="mcp-field-label">{t("settings.openaiAccounts.wakeModel")}</span>
          <CustomSelect
            className="mcp-field-input"
            value={wakeModel ?? ""}
            disabled={busy || !wakeModelReady || wakeModelSaving}
            onChange={(event) => {
              void onModelChange(event.target.value || null);
            }}
          >
            <option value="">
              {t("settings.openaiAccounts.wakeModelAuto")}
              {defaultWakeModel ? ` · ${defaultWakeModel}` : ""}
            </option>
            {wakeModel && !wakeModels.some((model) => model.modelId === wakeModel) ? (
              <option value={wakeModel}>{wakeModel}</option>
            ) : null}
            {wakeModels.map((model) => (
              <option key={model.modelId} value={model.modelId}>
                {model.displayName || model.modelId}
              </option>
            ))}
          </CustomSelect>
        </label>
        <span>
          {t(
            wakeModelSaving
              ? "settings.openaiAccounts.wakeModelSaving"
              : "settings.openaiAccounts.wakeModelHint",
          )}
        </span>
        {wakeModelError ? (
          <p className="codex-wake-model-error" role="alert">
            {t("settings.openaiAccounts.wakeModelFailed", { message: formatUserFacingError(wakeModelError, { translate: t }) })}
          </p>
        ) : null}
        {status ? (
          <div
            className="codex-account-wake-status"
            data-phase={status.phase}
            role="status"
            aria-live="polite"
          >
            {status.phase === "waking" ? (
              <Loader2 size={13} className="mcp-spin" />
            ) : (
              <Zap size={13} />
            )}
            <div>
              <span>{status.phase === "error" ? formatUserFacingError(status.message, { translate: t }) : status.message}</span>
              {status.reply ? <p>{status.reply}</p> : null}
            </div>
          </div>
        ) : null}
      </div>
      <footer className="settings-modal-footer">
        <button
          type="button"
          className="settings-modal-cancel"
          disabled={busy || wakeModelSaving}
          onClick={onClose}
        >
          {t("common.close")}
        </button>
        <button
          type="button"
          className="plan-button primary"
          disabled={
            busy ||
            !wakeModelReady ||
            wakeModelSaving ||
            !canWake ||
            status?.phase === "done"
          }
          onClick={() => void onWake()}
        >
          {status?.phase === "waking" ? (
            <Loader2 size={14} className="mcp-spin" />
          ) : (
            <Zap size={14} />
          )}
          {t("settings.openaiAccounts.wakeSend")}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
