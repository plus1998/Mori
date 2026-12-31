import "./user-error-details.css";
import { formatUserFacingError, getUserFacingError } from "./user-facing-error";
import { useTranslation } from "react-i18next";
import { i18n } from "./i18n";
import { useCallback, useEffect, useState } from "react";

export type AppMessageKind = "success" | "error" | "info";

export interface AppMessageState {
  kind: AppMessageKind;
  message: string;
}

interface AppMessageProps {
  message: string;
  kind?: AppMessageKind;
  onDismiss: () => void;
  durationMs?: number;
}

const DEFAULT_DURATION_MS: Record<AppMessageKind, number> = {
  success: 3200,
  error: 5200,
  info: 3600,
};

export function useAppMessage() {
  const [state, setState] = useState<AppMessageState | undefined>();

  const dismiss = useCallback(() => {
    setState(undefined);
  }, []);

  const show = useCallback((kind: AppMessageKind, message: string) => {
    setState({ kind, message });
  }, []);

  const showSuccess = useCallback((message: string) => show("success", message), [show]);
  const showError = useCallback((message: string) => show("error", message), [show]);
  const showInfo = useCallback((message: string) => show("info", message), [show]);

  return { state, dismiss, showSuccess, showError, showInfo };
}

export function AppMessage({
  message,
  kind = "success",
  onDismiss,
  durationMs = DEFAULT_DURATION_MS[kind],
}: AppMessageProps) {
  const { t } = useTranslation();
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => setDetailsOpen(false), [message, kind]);
  const presentation = kind === "error" ? getUserFacingError(message, { translate: t }) : undefined;
  useEffect(() => {
    if (detailsOpen) return;
    const timer = setTimeout(onDismiss, durationMs);
    return () => clearTimeout(timer);
  }, [message, durationMs, onDismiss, kind, detailsOpen]);

  return (
    <div
      className={`app-message app-message--${kind}`}
      role={kind === "error" ? "alert" : "status"}
      aria-live={kind === "error" ? "assertive" : "polite"}
    >
      {presentation?.message ?? message}
      {presentation?.detail ? <details key={message} className="user-error-details" onToggle={event => setDetailsOpen(event.currentTarget.open)}><summary>{t("userError.details")}</summary><pre>{presentation.detail}</pre></details> : null}
    </div>
  );
}

export function formatDurationMs(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Compatibility entrypoint: format only after the IPC operation has failed. */
export function formatIpcInvokeError(caught: unknown, fallback = i18n.t("desktopGlobal.operationFailed")): string {
  return formatUserFacingError(caught, { fallback });
}
