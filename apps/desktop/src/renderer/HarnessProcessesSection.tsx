import { ChevronRight, Cpu, Globe2, Link2, Loader2, MessageSquare, Power, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AcpProcessView, CodexAppServerProcessView } from "../shared/ipc";
import { startResourcePanelPolling } from "./resource-panel-polling";
import { coreDisplayName, coreIconSrc } from "./SidebarCoreSelector";

export type HarnessProcessItem =
  | { kind: "codex"; process: CodexAppServerProcessView }
  | { kind: "acp"; process: AcpProcessView };

export function harnessProcessKey(item: HarnessProcessItem): string {
  return `${item.kind}:${item.process.pid}`;
}

export function HarnessProcessRow({
  item,
  threads,
  stoppingKey,
  onStop,
}: {
  item: HarnessProcessItem;
  threads: readonly { id: string; title: string }[];
  stoppingKey: string | undefined;
  onStop: (item: HarnessProcessItem) => void;
}) {
  const { t } = useTranslation();
  const key = harnessProcessKey(item);
  const { pid, busy } = item.process;
  const logoSrc = item.kind === "codex" ? coreIconSrc("codex") : coreIconSrc("acp", item.process.acpAgentId);
  const harnessName = item.kind === "codex" ? "Codex" : coreDisplayName("acp", item.process.acpAgentId);

  const owner =
    item.kind === "acp"
      ? threads.find((thread) => thread.id === item.process.threadId)?.title || item.process.threadId
      : "";

  const account = item.process.account;
  const accountLabel =
    item.kind === "codex" && item.process.account
      ? [item.process.account.name ?? item.process.account.id, item.process.account.email]
          .filter(Boolean)
          .join(" · ")
      : account
        ? (account.name ?? account.id)
        : "";
  const accountBinding = item.kind === "codex" && item.process.account?.status === "binding";
  const accountTooltip = account
    ? accountBinding
      ? `${t("app.running.codexAccountBinding")} · ${accountLabel}\n${account.id}`
      : `${t("app.running.codexProcessAccount", { account: accountLabel })}\n${account.id}`
    : "";

  const proxyMode = item.process.proxy?.mode;
  const proxyEndpoint = item.process.proxy?.endpoint ?? "";
  const proxyModeLabel =
    proxyMode === "manual"
      ? t("app.running.codexProxyManual")
      : proxyMode === "system"
        ? t("app.running.codexProxySystem")
        : "";
  const proxyTooltip = proxyEndpoint
    ? proxyModeLabel
      ? `${t("app.running.codexProcessProxy", { proxy: proxyModeLabel })} · ${proxyEndpoint}`
      : proxyEndpoint
    : "";

  const bridgeEndpoint = item.kind === "codex" ? (item.process.proxy.bridgeEndpoint ?? "") : "";
  const bridgeTooltip = bridgeEndpoint ? t("app.running.codexProxyBridge", { endpoint: bridgeEndpoint }) : "";

  const statusTooltip = t(busy ? "app.running.codexAppServerBusy" : "app.running.codexAppServerRunning");
  const itemTooltip = [harnessName, statusTooltip, owner].filter(Boolean).join("\n");
  const stopAriaLabel =
    item.kind === "codex"
      ? t("app.running.stopCodexProcess", { pid })
      : t("app.running.stopAcpProcess", { name: harnessName, pid });

  const hasTags = Boolean(accountLabel || proxyEndpoint || bridgeEndpoint);

  return (
    <li
      className={busy ? "running-resources-row is-busy" : "running-resources-row"}
      data-busy={busy ? "true" : "false"}
      aria-busy={stoppingKey === key}
    >
      <span className="running-resources-kind is-harness" title={`${harnessName} · ${statusTooltip}`}>
        <img className="running-resources-harness-logo" src={logoSrc} alt="" aria-hidden />
        <span className="running-resources-live-dot" />
      </span>
      <div className="running-resources-item" title={itemTooltip}>
        {owner ? (
          <span className="running-resources-process-thread" title={owner}>
            <MessageSquare size={11} aria-hidden />
            <span className="running-resources-item-title">{owner}</span>
          </span>
        ) : null}
        {hasTags ? (
          <div className="running-resources-process-tags">
            {accountLabel ? (
              <span
                className={
                  accountBinding
                    ? "running-resources-process-tag is-account is-binding"
                    : "running-resources-process-tag is-account"
                }
                title={accountTooltip}
              >
                <UserRound size={11} aria-hidden />
                <span className="running-resources-process-tag-text">{accountLabel}</span>
              </span>
            ) : null}
            {proxyEndpoint ? (
              <span className="running-resources-process-tag is-proxy" title={proxyTooltip}>
                <Globe2 size={11} aria-hidden />
                <span className="running-resources-process-tag-text">{proxyEndpoint}</span>
              </span>
            ) : null}
            {bridgeEndpoint ? (
              <span className="running-resources-process-tag is-bridge" title={bridgeTooltip}>
                <Link2 size={11} aria-hidden />
                <span className="running-resources-process-tag-text">{bridgeEndpoint}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="running-resources-icon-button running-resources-exit-button is-destructive"
        disabled={stoppingKey !== undefined || busy}
        aria-label={stopAriaLabel}
        title={t(busy ? "app.running.codexProcessBusyHint" : "app.running.stopCodexProcessHint")}
        onClick={() => onStop(item)}
      >
        {stoppingKey === key ? (
          <Loader2 size={14} className="is-spinning" aria-hidden />
        ) : (
          <Power size={14} aria-hidden />
        )}
        <span>{t("app.running.exitProcess")}</span>
      </button>
    </li>
  );
}

export function HarnessProcessesSection({
  threads,
  onCountChange,
}: {
  threads: readonly { id: string; title: string }[];
  onCountChange: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<HarnessProcessItem[]>([]);
  const [error, setError] = useState("");
  const [stopError, setStopError] = useState("");
  const [loading, setLoading] = useState(true);
  const [stoppingKey, setStoppingKey] = useState<string>();
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    onCountChange(items.length);
  }, [onCountChange, items.length]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: exiting a process invalidates the snapshot.
  useEffect(() => {
    let cancelled = false;
    let fetching = false;
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        if (!window.eco) throw new Error("Desktop API unavailable");
        const [codexResult, acpResult] = await Promise.allSettled([
          window.eco.listCodexAppServerProcesses(),
          window.eco.listAcpProcesses(),
        ]);
        if (cancelled) return;
        const nextItems: HarnessProcessItem[] = [];
        const errors: string[] = [];
        if (codexResult.status === "fulfilled") {
          for (const process of codexResult.value) {
            nextItems.push({ kind: "codex", process });
          }
        } else {
          errors.push(String(codexResult.reason));
        }
        if (acpResult.status === "fulfilled") {
          for (const process of acpResult.value) {
            nextItems.push({ kind: "acp", process });
          }
        } else {
          errors.push(String(acpResult.reason));
        }
        setItems(nextItems);
        setError(errors.join("\n"));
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

  const stop = async (item: HarnessProcessItem) => {
    const key = harnessProcessKey(item);
    setStoppingKey(key);
    setStopError("");
    try {
      if (!window.eco) throw new Error("Desktop API unavailable");
      if (item.kind === "codex") {
        await window.eco.stopCodexAppServerProcess(item.process.pid);
      } else {
        await window.eco.stopAcpProcess(item.process.pid);
      }
      setItems((current) => current.filter((entry) => harnessProcessKey(entry) !== key));
      setEpoch((value) => value + 1);
    } catch (reason) {
      setStopError(String(reason));
    } finally {
      setStoppingKey(undefined);
    }
  };

  return (
    <section className="running-resources-section running-resources-harness-section">
      <details className="running-resources-details">
        <summary className="running-resources-section-title" aria-label={t("app.running.harnessProcesses")}>
          <ChevronRight className="running-resources-disclosure-icon" size={13} aria-hidden />
          <Cpu size={14} aria-hidden />
          {t("app.running.harnessProcesses")}
          <span className="running-resources-count">{items.length}</span>
        </summary>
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
        {!loading && !error && items.length === 0 ? (
          <p className="running-resources-empty">{t("app.running.noHarnessProcesses")}</p>
        ) : null}
        <ul className="running-resources-list" aria-label={t("app.running.harnessProcesses")}>
          {items.map((item) => (
            <HarnessProcessRow
              key={harnessProcessKey(item)}
              item={item}
              threads={threads}
              stoppingKey={stoppingKey}
              onStop={(entry) => void stop(entry)}
            />
          ))}
        </ul>
      </details>
    </section>
  );
}
