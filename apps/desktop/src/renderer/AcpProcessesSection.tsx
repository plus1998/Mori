import { ChevronRight, Cpu, Loader2, MessageSquare, Power } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ACP_PROCESS_IDLE_TIMEOUT_MS, type AcpProcessView } from "../shared/ipc";
import { startResourcePanelPolling } from "./resource-panel-polling";

export function AcpProcessesSection({
  threads,
  onCountChange,
}: {
  threads: readonly { id: string; title: string }[];
  onCountChange: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [processes, setProcesses] = useState<AcpProcessView[]>([]);
  const [error, setError] = useState("");
  const [stopError, setStopError] = useState("");
  const [loading, setLoading] = useState(true);
  const [stopping, setStopping] = useState<number>();
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    onCountChange(processes.length);
  }, [onCountChange, processes.length]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: exiting a process invalidates the snapshot.
  useEffect(() => {
    let cancelled = false;
    let fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        if (!window.eco) throw new Error("Desktop API unavailable");
        const snapshot = await window.eco.listAcpProcesses();
        if (!cancelled) {
          setProcesses(snapshot);
          setError("");
        }
      } catch (reason) {
        if (!cancelled) setError(String(reason));
      } finally {
        fetching = false;
        if (!cancelled) setLoading(false);
      }
    };
    const stopPolling = startResourcePanelPolling(refresh, 2000);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [epoch]);

  const stop = async (pid: number) => {
    setStopping(pid);
    setStopError("");
    try {
      if (!window.eco) throw new Error("Desktop API unavailable");
      await window.eco.stopAcpProcess(pid);
      setProcesses((current) => current.filter((process) => process.pid !== pid));
      setEpoch((value) => value + 1);
    } catch (reason) {
      setStopError(String(reason));
    } finally {
      setStopping(undefined);
    }
  };

  return (
    <section className="running-resources-section running-resources-acp-section">
      <details className="running-resources-details">
        <summary className="running-resources-section-title" aria-label={t("app.running.acpProcesses")}>
          <ChevronRight className="running-resources-disclosure-icon" size={13} aria-hidden />
          <Cpu size={14} aria-hidden />
          {t("app.running.acpProcesses")}
          <span className="running-resources-count">{processes.length}</span>
        </summary>
        <p className="running-resources-empty">
          {t("app.running.acpIdleReleaseHint", { minutes: ACP_PROCESS_IDLE_TIMEOUT_MS / 60_000 })}
        </p>
        {error ? (
          <p className="running-resources-error" role="alert">
            {t("app.running.loadFailed", { detail: error })}
          </p>
        ) : null}
        {stopError ? (
          <p className="running-resources-error" role="alert">
            {stopError}
          </p>
        ) : null}
        {loading ? (
          <p className="running-resources-empty" role="status">
            <Loader2 size={15} className="is-spinning" aria-hidden />
            {t("app.running.loading")}
          </p>
        ) : null}
        {!loading && !error && processes.length === 0 ? (
          <p className="running-resources-empty">{t("app.running.noAcpProcesses")}</p>
        ) : null}
        <ul className="running-resources-list" aria-label={t("app.running.acpProcesses")}>
          {processes.map((process) => {
            const label = process.acpAgentId === "antigravity" ? "agy acp" : "cursor agent acp";
            const owner = threads.find((thread) => thread.id === process.threadId)?.title || process.threadId;
            const accountLabel = process.account ? (process.account.name ?? process.account.id) : "";
            const proxyLabel =
              process.proxy?.mode === "manual"
                ? t("app.running.codexProxyManual")
                : process.proxy?.mode === "system"
                  ? t("app.running.codexProxySystem")
                  : "";
            return (
              <li key={process.pid} className="running-resources-row" aria-busy={stopping === process.pid}>
                <span className="running-resources-kind is-codex">
                  <Cpu size={17} aria-hidden />
                  <span className="running-resources-live-dot" />
                </span>
                <div className="running-resources-item" title={`${label}\nPID ${process.pid}\n${owner}`}>
                  <span className="running-resources-item-title">{label}</span>
                  <span className="running-resources-meta">
                    <span className="running-resources-endpoint">
                      {t("app.running.codexAppServerPid", { pid: process.pid })}
                    </span>
                    <span className="running-resources-meta-divider" aria-hidden />
                    <span className="running-resources-owner">
                      {t(
                        process.busy ? "app.running.codexAppServerBusy" : "app.running.codexAppServerRunning",
                      )}
                    </span>
                  </span>
                  <span className="running-resources-meta" title={owner}>
                    <MessageSquare size={11} aria-hidden />
                    <span className="running-resources-owner">{owner}</span>
                  </span>
                  {process.account ? (
                    <span
                      className="running-resources-process-detail"
                      title={`${accountLabel}\n${process.account.id}`}
                    >
                      {t("app.running.codexProcessAccount", { account: accountLabel })}
                    </span>
                  ) : null}
                  {process.proxy?.endpoint ? (
                    <span
                      className="running-resources-process-detail is-proxy"
                      title={
                        proxyLabel ? `${proxyLabel} · ${process.proxy.endpoint}` : process.proxy.endpoint
                      }
                    >
                      {proxyLabel
                        ? `${t("app.running.codexProcessProxy", { proxy: proxyLabel })} · ${process.proxy.endpoint}`
                        : process.proxy.endpoint}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="running-resources-icon-button running-resources-exit-button is-destructive"
                  disabled={stopping !== undefined || process.busy}
                  aria-label={t("app.running.stopAcpProcess", { name: label, pid: process.pid })}
                  title={t(
                    process.busy ? "app.running.codexProcessBusyHint" : "app.running.stopCodexProcessHint",
                  )}
                  onClick={() => void stop(process.pid)}
                >
                  {stopping === process.pid ? (
                    <Loader2 size={14} className="is-spinning" aria-hidden />
                  ) : (
                    <Power size={14} aria-hidden />
                  )}
                  <span>{t("app.running.exitProcess")}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
