import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import "./capability-settings.css";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { SettingsPage, SettingsSection } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { AlertTriangle, CheckCircle, Download, FolderOpen, GripVertical, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  COMPUTER_USE_ENGINES,
  type ComputerUseActionApprovalMode,
  type ComputerUseEngine,
  type ComputerUseSettingsSnapshot,
  type CuaDriverDownloadProgress,
  type CuaDriverInstallStatus,
  DEFAULT_COMPUTER_USE_ENGINE,
} from "../shared/computer-use";
import { PACKAGED_SCREEN_RECORDING_APP_LABEL } from "../shared/computer-use-screen-host";

interface ComputerUseDoctorResult {
  ok: boolean;
  /** True when the package's onboarding window was launched (macOS accessibility missing). */
  onboardingLaunched: boolean;
  /** True when Eco opened Screen Recording prefs (host screen TCC missing). */
  screenPromptOpened?: boolean;
  screenRecordingAppLabel?: string;
  reason?: string;
  output?: string;
  /** Diagnostics when the launched onboarding process failed or exited. */
  onboardingError?: string;
  missing?: string[];
}

interface DoctorStatus {
  kind: "ok" | "error";
  text: string;
}

interface ComputerUseSettingsPanelProps {
  settings: ComputerUseSettingsSnapshot;
  availability?: { available: boolean; reason?: string };
  onSave: (settings: ComputerUseSettingsSnapshot) => Promise<void>;
  onRunDoctor?: (engine?: ComputerUseEngine) => Promise<ComputerUseDoctorResult>;
  onCheckPermissionStatus?: (engine?: ComputerUseEngine) => Promise<{ ok: boolean; missing: string[] }>;
}

const PERMISSION_POLL_INTERVAL_MS = 3_000;

const ACTION_APPROVAL_OPTIONS: ComputerUseActionApprovalMode[] = ["always_ask", "always_allow"];

function resolveScreenRecordingAppLabel(explicit?: string): string {
  if (explicit?.trim()) {
    return explicit.trim();
  }
  const fromPreload = typeof window !== "undefined" ? window.eco?.screenRecordingAppLabel?.trim() : undefined;
  if (fromPreload) {
    return fromPreload;
  }
  return typeof window !== "undefined" && window.eco?.isPackaged === true
    ? PACKAGED_SCREEN_RECORDING_APP_LABEL
    : "Electron";
}

function computerUseDoctorHint(
  t: (key: string, options?: Record<string, string>) => string,
  options: {
    platform: string | undefined;
    engine: ComputerUseEngine;
    missing?: string[];
    screenApp: string;
  },
): string {
  if (options.platform === "win32") return t("settings.computerUse.doctorHintWindows");
  if (options.platform === "linux") return t("settings.computerUse.doctorHintLinux");
  const missing = options.missing ?? [];
  const screenApp = options.screenApp;
  const needsAccessibility = missing.includes("accessibility");
  const needsScreen = missing.includes("screenRecording");
  if (options.engine === "cua") {
    if (needsAccessibility && needsScreen) {
      return t("settings.computerUse.cuaDoctorHintBoth", { screenApp });
    }
    if (needsAccessibility) {
      return t("settings.computerUse.cuaDoctorHintAccessibility", { screenApp });
    }
    if (needsScreen) {
      return t("settings.computerUse.cuaDoctorHintScreen", { screenApp });
    }
    return t("settings.computerUse.cuaDoctorOnboardingHint", { screenApp });
  }
  if (needsAccessibility && needsScreen) {
    return t("settings.computerUse.doctorHintBoth", { screenApp });
  }
  if (needsAccessibility) {
    return t("settings.computerUse.doctorHintAccessibility");
  }
  if (needsScreen) {
    return t("settings.computerUse.doctorHintScreen", { screenApp });
  }
  return t("settings.computerUse.doctorOnboardingHint", { screenApp });
}

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function ComputerUseSettingsPanel({
  settings,
  availability,
  onSave,
  onRunDoctor,
  onCheckPermissionStatus,
}: ComputerUseSettingsPanelProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [doctorBusy, setDoctorBusy] = useState(false);
  const [doctorStatus, setDoctorStatus] = useState<DoctorStatus | undefined>();
  const [cuaStatus, setCuaStatus] = useState<CuaDriverInstallStatus | undefined>();
  const [cuaDownloading, setCuaDownloading] = useState(false);
  const [cuaProgress, setCuaProgress] = useState<CuaDriverDownloadProgress | undefined>();
  const [cuaError, setCuaError] = useState<string | undefined>();
  const [pendingCuaSelection, setPendingCuaSelection] = useState(false);
  const pollTimerRef = useRef<number | undefined>(undefined);
  const hostPlatform = typeof window !== "undefined" ? window.eco?.platform : undefined;
  const screenApp = resolveScreenRecordingAppLabel();

  function stopPermissionPolling() {
    if (pollTimerRef.current !== undefined) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = undefined;
    }
  }

  useEffect(() => stopPermissionPolling, []);

  useEffect(() => {
    let cancelled = false;
    void window.eco?.getComputerUseCuaStatus?.().then((status) => {
      if (!cancelled) {
        setCuaStatus(status);
      }
    }).catch(() => undefined);
    const unsubscribe = window.eco?.onComputerUseCuaDownloadProgress?.((progress) => {
      if (!cancelled) {
        setCuaProgress(progress);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const savedEngine = settings.engine ?? DEFAULT_COMPUTER_USE_ENGINE;
  const selectedEngine: ComputerUseEngine = pendingCuaSelection ? "cua" : savedEngine;
  const cuaNeedsDownload = selectedEngine === "cua" && cuaStatus?.installed === false;
  const unavailable = settings.agentIntegrationEnabled && availability?.available === false;
  const unavailableReason = availability?.reason ?? t("settings.computerUse.agentUnknownReason");

  async function save(next: ComputerUseSettingsSnapshot): Promise<boolean> {
    if (busy) {
      return false;
    }
    setBusy(true);
    try {
      await onSave(next);
      stopPermissionPolling();
      setDoctorStatus(undefined);
      return true;
    } catch (error) {
      // Master switch on while permissions are missing throws with guidance;
      // surface it here (the onboarding window is opened by the main process).
      setDoctorStatus({ kind: "error", text: error instanceof Error ? error.message : String(error) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  function startPermissionPolling(targetEngine: ComputerUseEngine, autoSwitchToCua: boolean) {
    if (!onCheckPermissionStatus) {
      return;
    }
    stopPermissionPolling();
    pollTimerRef.current = window.setInterval(() => {
      void onCheckPermissionStatus(targetEngine).then(async (status) => {
        if (!status.ok) {
          return;
        }
        stopPermissionPolling();
        if (autoSwitchToCua && targetEngine === "cua") {
          const switched = await save({
            ...settings,
            engine: "cua",
          });
          if (switched) {
            setPendingCuaSelection(false);
            setDoctorStatus({ kind: "ok", text: t("settings.computerUse.doctorOk") });
          }
          return;
        }
        setDoctorStatus({ kind: "ok", text: t("settings.computerUse.doctorOk") });
      });
    }, PERMISSION_POLL_INTERVAL_MS);
  }

  async function handleEngineChange(nextEngine: ComputerUseEngine) {
    setCuaError(undefined);
    if (nextEngine === "open_computer_use") {
      stopPermissionPolling();
      setPendingCuaSelection(false);
      await save({
        ...settings,
        engine: "open_computer_use",
      });
      return;
    }
    let latestStatus = cuaStatus;
    if (!latestStatus?.installed && window.eco?.getComputerUseCuaStatus) {
      try {
        latestStatus = await window.eco.getComputerUseCuaStatus();
        setCuaStatus(latestStatus);
      } catch {
        // fall through to show download prompt or explicit save error
      }
    }
    if (latestStatus && !latestStatus.installed) {
      setPendingCuaSelection(true);
      setDoctorStatus(undefined);
      return;
    }
    const switched = await save({
      ...settings,
      engine: "cua",
    });
    if (switched) {
      setPendingCuaSelection(false);
    } else {
      setPendingCuaSelection(true);
      startPermissionPolling("cua", true);
    }
  }

  async function handleDownloadCua() {
    if (cuaDownloading || !window.eco?.downloadComputerUseCua) {
      return;
    }
    setCuaDownloading(true);
    setCuaError(undefined);
    setCuaProgress({ phase: "downloading", receivedBytes: 0, percent: 0 });
    try {
      const nextStatus = await window.eco.downloadComputerUseCua();
      setCuaStatus(nextStatus);
      if (!nextStatus.installed) {
        setCuaError(nextStatus.reason ?? t("settings.computerUse.cuaDownloadFailed"));
        return;
      }
      const switched = await save({
        ...settings,
        engine: "cua",
      });
      if (switched) {
        setPendingCuaSelection(false);
      } else {
        setPendingCuaSelection(true);
        startPermissionPolling("cua", true);
      }
    } catch (error) {
      setCuaError(error instanceof Error ? error.message : String(error));
    } finally {
      setCuaDownloading(false);
    }
  }

  function formatDownloadProgressText(): string {
    if (!cuaProgress) {
      return t("settings.computerUse.cuaDownloading");
    }
    if (cuaProgress.phase === "verifying") {
      return t("settings.computerUse.cuaVerifying");
    }
    if (cuaProgress.phase === "extracting") {
      return t("settings.computerUse.cuaExtracting");
    }
    if (cuaProgress.totalBytes && cuaProgress.totalBytes > 0) {
      return t("settings.computerUse.cuaDownloadingProgress", {
        percent: String(cuaProgress.percent ?? 0),
        received: formatMegabytes(cuaProgress.receivedBytes),
        total: formatMegabytes(cuaProgress.totalBytes),
      });
    }
    if (cuaProgress.receivedBytes > 0) {
      return t("settings.computerUse.cuaDownloadingBytes", {
        received: formatMegabytes(cuaProgress.receivedBytes),
      });
    }
    return t("settings.computerUse.cuaDownloading");
  }

  async function runDoctor() {
    if (!onRunDoctor || doctorBusy) {
      return;
    }
    stopPermissionPolling();
    setDoctorBusy(true);
    const targetEngine = selectedEngine;
    try {
      const result = await onRunDoctor(targetEngine);
      if (result.ok) {
        if (pendingCuaSelection && targetEngine === "cua") {
          const switched = await save({
            ...settings,
            engine: "cua",
          });
          if (switched) {
            setPendingCuaSelection(false);
          }
        }
        setDoctorStatus({ kind: "ok", text: t("settings.computerUse.doctorOk") });
        return;
      }
      if (result.missing === undefined && result.reason) {
        setDoctorStatus({ kind: "error", text: result.reason });
        return;
      }
      const hintScreenApp = resolveScreenRecordingAppLabel(result.screenRecordingAppLabel);
      const hint = computerUseDoctorHint(
        (key, options) => (options === undefined ? t(key) : t(key, options)),
        {
          platform: hostPlatform,
          engine: targetEngine,
          ...(result.missing === undefined ? {} : { missing: result.missing }),
          screenApp: hintScreenApp,
        },
      );
      const remediating = result.onboardingLaunched || Boolean(result.screenPromptOpened);
      if (remediating) {
        setDoctorStatus({
          kind: "error",
          text: `${hint} ${t("settings.computerUse.waitingForPermissions")}`,
        });
        startPermissionPolling(targetEngine, pendingCuaSelection && targetEngine === "cua");
        return;
      }
      setDoctorStatus({
        kind: "error",
        text: result.onboardingError ? `${hint} ${result.onboardingError}` : hint,
      });
    } catch (error) {
      setDoctorStatus({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setDoctorBusy(false);
    }
  }

  const unavailableText = t("settings.computerUse.statusUnavailable", { reason: unavailableReason });
  const status =
    doctorStatus ?? (unavailable ? { kind: "error" as const, text: unavailableText } : undefined);

  return (
    <SettingsPage
      className="browser-settings capability-settings-page"
      title={t("settings.computerUse")}
      description={t("settings.computerUse.pageDesc")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("settings.computerUse.masterTitle")}
          description={t("settings.computerUse.masterHint")}
          control={(controlProps) => (
            <Switch
              {...controlProps}
              title={t(
                settings.agentIntegrationEnabled ? "composer.enabledNamed" : "composer.disabledNamed",
                {
                  name: t("settings.computerUse.masterTitle"),
                },
              )}
              checked={settings.agentIntegrationEnabled}
              disabled={busy || cuaDownloading}
              onCheckedChange={(checked) =>
                void save({
                  ...settings,
                  engine: savedEngine,
                  agentIntegrationEnabled: checked,
                })
              }
            />
          )}
        />
        <SettingsRow
          label={t("settings.computerUse.engine")}
          description={
            selectedEngine === "cua" && cuaStatus?.installed
              ? t("settings.computerUse.engineHint.cuaInstalled", {
                  version: cuaStatus.installedVersion ?? cuaStatus.version,
                })
              : t(`settings.computerUse.engineHint.${selectedEngine}`)
          }
          stackControlOnNarrow
          control={(controlProps) => (
            <label className="browser-settings-select">
              <span className="sr-only">{t("settings.computerUse.engine")}</span>
              <SettingsSelect
                {...controlProps}
                variant="inline"
                value={selectedEngine}
                disabled={busy || cuaDownloading}
                onChange={(event) => void handleEngineChange(event.target.value as ComputerUseEngine)}
              >
                {COMPUTER_USE_ENGINES.map((engine) => (
                  <option key={engine} value={engine}>
                    {t(`settings.computerUse.engine.${engine}`)}
                  </option>
                ))}
              </SettingsSelect>
            </label>
          )}
        />
      </SettingsGroup>

      {cuaNeedsDownload || cuaDownloading || cuaError ? (
        <div className="computer-use-status">
          <div
            className={
              cuaError
                ? "computer-use-alert computer-use-alert-error"
                : "computer-use-alert"
            }
            role="status"
          >
            {cuaError ? (
              <AlertTriangle size={14} aria-hidden />
            ) : (
              <Download size={14} aria-hidden />
            )}
            <p>
              {cuaDownloading
                ? formatDownloadProgressText()
                : cuaError
                  ? cuaError
                  : cuaStatus?.supported === false
                    ? (cuaStatus.reason ?? t("settings.computerUse.cuaUnsupported"))
                    : t("settings.computerUse.cuaDownloadRequired", {
                        version: cuaStatus?.version ?? "0.73.7",
                        sizeMb: String(cuaStatus?.downloadSizeMb ?? 43),
                      })}
            </p>
          </div>
          {cuaStatus?.supported !== false ? (
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={cuaDownloading || busy}
              onClick={() => void handleDownloadCua()}
            >
              {cuaDownloading
                ? t("settings.computerUse.cuaDownloadingButton")
                : pendingCuaSelection
                  ? t("settings.computerUse.cuaDownloadAndSwitch")
                  : t("settings.computerUse.cuaDownloadButton")}
            </SettingsButton>
          ) : null}
        </div>
      ) : null}

      <p className="computer-use-note" role="note">
        <Info size={13} aria-hidden />
        {t("settings.computerUse.sharedDesktopWarning")}
      </p>

      {status || onRunDoctor ? (
        <div className="computer-use-status">
          {status ? (
            <div
              className={
                status.kind === "ok"
                  ? "computer-use-alert computer-use-alert-ok"
                  : "computer-use-alert computer-use-alert-error"
              }
              role="status"
            >
              {status.kind === "ok" ? (
                <CheckCircle size={14} aria-hidden />
              ) : (
                <AlertTriangle size={14} aria-hidden />
              )}
              <p>{status.text}</p>
            </div>
          ) : null}
          {onRunDoctor ? (
            <SettingsButton
              variant="secondary"
              type="button"
              disabled={doctorBusy || busy}
              onClick={() => void runDoctor()}
            >
              {doctorBusy ? t("settings.computerUse.doctorBusy") : t("settings.computerUse.runDoctor")}
            </SettingsButton>
          ) : null}
          {hostPlatform === "darwin" && selectedEngine === "cua" && cuaStatus?.installed ? (
            <>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => void window.eco?.openComputerUseCuaFloatingHelper?.()}
              >
                <GripVertical size={13} aria-hidden />
                {t("settings.computerUse.openCuaFloatingHelper")}
              </SettingsButton>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => void window.eco?.revealComputerUseCuaApp?.()}
              >
                <FolderOpen size={13} aria-hidden />
                {t("settings.computerUse.revealCuaApp")}
              </SettingsButton>
            </>
          ) : null}
        </div>
      ) : null}

      {settings.agentIntegrationEnabled ? (
        <SettingsSection title={t("settings.computerUse.permissions")}>
          <SettingsGroup>
            <SettingsRow
              label={t("settings.computerUse.actionApproval")}
              description={t("settings.computerUse.actionApprovalHint")}
              stackControlOnNarrow
              control={(controlProps) => (
                <label className="browser-settings-select">
                  <span className="sr-only">{t("settings.computerUse.actionApproval")}</span>
                  <SettingsSelect
                    {...controlProps}
                    variant="inline"
                    value={settings.actionApprovalMode}
                    disabled={busy}
                    onChange={(event) =>
                      void save({
                        ...settings,
                        actionApprovalMode: event.target.value as ComputerUseActionApprovalMode,
                      })
                    }
                  >
                    {ACTION_APPROVAL_OPTIONS.map((mode) => (
                      <option key={mode} value={mode}>
                        {t(`settings.computerUse.actionApproval.${mode}`)}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
              )}
            />
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      {hostPlatform === "darwin" ? (
        <p className="computer-use-note" role="note">
          <Info size={13} aria-hidden />
          {t(
            selectedEngine === "cua"
              ? "settings.computerUse.cuaHostPermissionNote"
              : "settings.computerUse.screenRecordingHostNote",
            { screenApp },
          )}
        </p>
      ) : null}
    </SettingsPage>
  );
}
