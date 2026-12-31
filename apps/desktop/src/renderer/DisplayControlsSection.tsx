import { UserFacingErrorText } from "./UserFacingErrorText";
import { Ban, Contrast, LockKeyholeOpen, Power, PowerOff, RotateCcw, Sun, SunDim } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  DisplayControlChange,
  DisplayControlMonitor,
  DisplayControlState,
} from "../shared/display-control";
import { formatAccelerator } from "../shared/keyboard-shortcuts";
import { useKeyboardShortcuts } from "./keyboard-shortcuts";
import { startResourcePanelPolling } from "./resource-panel-polling";

function desktopApi() {
  if (!window.eco) throw new Error("Desktop API unavailable");
  return window.eco;
}

function monitorMethodIcon(display: DisplayControlMonitor) {
  if (display.status === "disabled") {
    return <PowerOff className="running-display-screen-badge is-disabled" size={11} aria-hidden />;
  }
  if (display.status === "unsupported") {
    return <Ban className="running-display-screen-badge is-unsupported" size={11} aria-hidden />;
  }
  if (display.status === "restorePending") {
    return <RotateCcw className="running-display-screen-badge is-pending" size={11} aria-hidden />;
  }
  if (display.method === "backlight") {
    return <Sun className="running-display-screen-badge is-backlight" size={11} aria-hidden />;
  }
  if (display.method === "software") {
    return <Contrast className="running-display-screen-badge is-software" size={11} aria-hidden />;
  }
  return null;
}

export function DisplayControlsView({
  state,
  recovery,
  busy,
  error,
  onChange,
}: {
  state: DisplayControlState | undefined;
  recovery: string;
  busy: boolean;
  error: string;
  onChange: (input: DisplayControlChange) => void;
}) {
  const { t } = useTranslation();
  const recoveryLabel = recovery || t("moriUi.keyboardShortcutsSettings.unassigned");
  const dimScreenHint = t("app.running.dimScreenHint").replace("⌘⇧L", recoveryLabel);
  const softwareDimmingHint = t("app.running.softwareDimmingHint").replace("⌘⇧L", recoveryLabel);
  const displays = state?.displays ?? [];
  const preventAutoLock = state?.preventAutoLock ?? false;
  const dimmed = state?.dimmed ?? false;
  const dimDisabled = !state || (!state.brightnessAvailable && !dimmed && !(state.pendingRestores > 0)) || busy;
  const powerControlAvailable = Boolean(state?.powerControlAvailable);
  const onlineDisplayCount = displays.filter((display) => display.status !== "disabled").length;

  return (
    <section className="running-display-controls" aria-label={t("app.running.displayControls")}>
      <div className="running-display-tiles">
        <button
          type="button"
          role="switch"
          aria-checked={preventAutoLock}
          className={preventAutoLock ? "running-display-tile is-active" : "running-display-tile"}
          disabled={!state || busy}
          title={t("app.running.preventAutoLockHint")}
          onClick={() => onChange({ control: "preventAutoLock", enabled: !preventAutoLock })}
        >
          <span className="running-display-tile-head">
            <span className="running-display-tile-icon" aria-hidden>
              <LockKeyholeOpen size={15} />
            </span>
            <span className="running-display-tile-indicator" aria-hidden />
          </span>
          <span className="running-display-tile-label">{t("app.running.preventAutoLock")}</span>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={dimmed}
          className={
            dimmed ? "running-display-tile is-dim-tile is-active" : "running-display-tile is-dim-tile"
          }
          disabled={dimDisabled}
          title={dimScreenHint}
          onClick={() => onChange({ control: "dimmed", enabled: !dimmed })}
        >
          <span className="running-display-tile-head">
            <span className="running-display-tile-icon" aria-hidden>
              <SunDim size={15} />
            </span>
            {recovery ? (
              <kbd className="running-display-kbd">{recovery}</kbd>
            ) : (
              <span className="running-display-tile-indicator" aria-hidden />
            )}
          </span>
          <span className="running-display-tile-label">{t("app.running.dimScreen")}</span>
        </button>
      </div>

      {displays.length > 0 ? (
        <ul className="running-display-monitors-grid" aria-label={t("app.running.connectedDisplays")}>
          {displays.map((display, index) => {
            const name =
              display.name ||
              t(display.internal ? "app.running.internalDisplay" : "app.running.externalDisplay", {
                number: index + 1,
              });
            const statusText = [
              display.method ? t(`app.running.displayMethod.${display.method}`) : "",
              t(`app.running.displayStatus.${display.status}`),
            ]
              .filter(Boolean)
              .join(" · ");
            const tooltip = [
              `${name} · ${index + 1}`,
              statusText,
              display.method === "software" ? softwareDimmingHint : "",
              display.error ?? "",
            ]
              .filter(Boolean)
              .join("\n");
            const visualStatus = display.status === "ready" && dimmed ? "dimmed" : display.status;
            const isDisabled = display.status === "disabled";
            const isLastOnline = !isDisabled && onlineDisplayCount <= 1;
            return (
              <li
                key={display.key}
                className={`running-display-monitor-card is-${visualStatus} ${display.internal ? "is-internal" : "is-external"}`}
                data-status={visualStatus}
                data-method={display.method ?? "none"}
                title={tooltip}
              >
                <span className="running-display-screen-graphic" aria-hidden>
                  <span className="running-display-screen-frame">
                    <span className="running-display-screen-index">{index + 1}</span>
                    <span className="running-display-screen-dot" />
                    {monitorMethodIcon(display)}
                  </span>
                  <span className="running-display-screen-stand" />
                </span>
                {powerControlAvailable ? (
                  <span className="running-display-monitor-footer">
                    <span className="running-display-monitor-name">{name}</span>
                    <button
                      type="button"
                      className={isDisabled ? "running-display-power-btn is-off" : "running-display-power-btn"}
                      disabled={busy || (!isDisabled && isLastOnline)}
                      aria-label={t(isDisabled ? "app.running.enableDisplay" : "app.running.disableDisplay", { name })}
                      title={isDisabled ? t("app.running.enableDisplayHint") : isLastOnline ? t("app.running.keepOneDisplayHint") : t("app.running.disableDisplayHint")}
                      onClick={() => onChange({ control: "displayPower", displayKey: display.key, enabled: isDisabled })}
                    >
                      <Power size={11} aria-hidden />
                    </button>
                  </span>
                ) : (
                  <span className="running-display-monitor-name">{name}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {state && !state.brightnessAvailable && !dimmed ? (
        <p className="running-display-monitor-hint" role="status">
          {t("app.running.brightnessUnavailable")}
        </p>
      ) : null}
      {state?.pendingRestores ? (
        <p className="running-display-monitor-hint" role="status">
          {t("app.running.pendingDisplayRestores", { count: state.pendingRestores })}
        </p>
      ) : null}
      {error || state?.error || state?.brightnessError ? (
        <p className="running-resources-error" role="alert">
          <UserFacingErrorText error={error || state?.error || state?.brightnessError} />
        </p>
      ) : null}
    </section>
  );
}

export function DisplayControlsSection() {
  const { bindings } = useKeyboardShortcuts();
  const recovery = (bindings["restore-display"] ?? [])
    .map((key) => formatAccelerator(key, window.eco?.platform ?? "darwin"))
    .join(" / ");
  const [state, setState] = useState<DisplayControlState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const supported = window.eco?.platform === "darwin" || window.eco?.platform === "win32";

  useEffect(() => {
    if (!supported) return;
    mounted.current = true;
    let fetching = false;
    const refresh = async () => {
      if (fetching || busyRef.current) return;
      fetching = true;
      try {
        const next = await desktopApi().getDisplayControlState();
        if (mounted.current && !busyRef.current) {
          setState(next);
          setError("");
        }
      } catch (reason) {
        if (mounted.current) setError(String(reason));
      } finally {
        fetching = false;
      }
    };
    const stopPolling = startResourcePanelPolling(refresh, 1500);
    return () => {
      mounted.current = false;
      stopPolling();
    };
  }, [supported]);

  if (!supported) return null;

  const change = async (input: DisplayControlChange) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await desktopApi().setDisplayControl(input);
      if (mounted.current) setState(next);
    } catch (reason) {
      if (mounted.current) setError(String(reason));
      try {
        const latest = await desktopApi().getDisplayControlState();
        if (mounted.current) setState(latest);
      } catch {
        /* Preserve the action error if state sync also fails. */
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <DisplayControlsView
      state={state}
      recovery={recovery}
      busy={busy}
      error={error}
      onChange={(input) => void change(input)}
    />
  );
}
