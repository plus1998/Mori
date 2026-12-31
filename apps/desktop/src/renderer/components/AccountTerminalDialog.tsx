import { UserFacingErrorText } from "../UserFacingErrorText";
import { useEffect, useId, useMemo, useState } from "react";
import { Check, Copy, Folder, FolderOpen, Globe2, Loader2, Search, Terminal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  AntigravityAccountView,
  ExternalTerminalId,
  ExternalTerminalApp,
} from "../../shared/ipc";
import type { OpenAIAccountProxyMode } from "../../shared/openai-account";
import type { SchedulingProjectOption } from "../SchedulingProjectField";
import { pathToName } from "../../shared/home-project";
import "./account-terminal-dialog.css";

const PREFERRED_TERMINAL_STORAGE_KEY = "mori.antigravity.externalTerminalId";

function readPreferredTerminalId(): ExternalTerminalId | undefined {
  try {
    const raw = window.localStorage.getItem(PREFERRED_TERMINAL_STORAGE_KEY);
    if (
      raw === "terminal" ||
      raw === "iterm" ||
      raw === "ghostty" ||
      raw === "wezterm" ||
      raw === "kitty" ||
      raw === "alacritty"
    ) {
      return raw;
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return undefined;
}

function savePreferredTerminalId(id: ExternalTerminalId): void {
  try {
    window.localStorage.setItem(PREFERRED_TERMINAL_STORAGE_KEY, id);
  } catch {
    // Ignore storage write failures in restricted environments.
  }
}

function isSocksManualProxy(account: { proxyMode?: OpenAIAccountProxyMode | undefined; proxyUrl?: string | undefined }): boolean {
  return account.proxyMode === "manual" && /^socks/iu.test((account.proxyUrl ?? "").trim());
}

export function AccountTerminalDialog({
  provider,
  account,
  projects,
  currentProjectPath,
  onClose,
}: {
  provider: "antigravity" | "codex" | "grok";
  account: Pick<AntigravityAccountView, "id" | "name"> & {
    proxyMode?: OpenAIAccountProxyMode | undefined;
    proxyUrl?: string | undefined;
  };
  projects: readonly SchedulingProjectOption[];
  currentProjectPath?: string | undefined;
  onClose: () => void;
}) {
  const { i18n, t } = useTranslation();
  const zh = i18n.language === "zh-CN";
  const titleId = useId();

  const initialWorkspace = useMemo(() => {
    const active = currentProjectPath?.trim();
    if (active) return active;
    return projects[0]?.path ?? "";
  }, [currentProjectPath, projects]);

  const [workspacePath, setWorkspacePath] = useState(initialWorkspace);
  const [projectQuery, setProjectQuery] = useState("");
  const [terminals, setTerminals] = useState<ExternalTerminalApp[]>([]);
  const [loadingTerminals, setLoadingTerminals] = useState(true);
  const [terminalId, setTerminalId] = useState<ExternalTerminalId | "">("");
  const [busy, setBusy] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [usesMoriProxyBridge, setUsesMoriProxyBridge] = useState(
    () => (provider === "antigravity" || provider === "grok") && isSocksManualProxy(account),
  );
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoadingTerminals(true);
    void (async () => {
      try {
        const list = (await window.eco?.listExternalTerminals()) ?? [];
        if (!active) return;
        setTerminals(list);
        const preferred = readPreferredTerminalId();
        const initial =
          (preferred && list.find((item) => item.id === preferred)?.id) ?? list[0]?.id ?? "";
        setTerminalId(initial);
      } catch (failure) {
        if (active) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      } finally {
        if (active) setLoadingTerminals(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const projectItems = useMemo(() => {
    const items: SchedulingProjectOption[] = [...projects];
    const trimmed = workspacePath.trim();
    if (trimmed && !items.some((item) => item.path === trimmed)) {
      items.unshift({ path: trimmed, name: pathToName(trimmed) });
    }
    const needle = projectQuery.trim().toLocaleLowerCase();
    if (!needle) return items;
    const named: SchedulingProjectOption[] = [];
    const pathed: SchedulingProjectOption[] = [];
    for (const item of items) {
      if (item.name.toLocaleLowerCase().includes(needle)) named.push(item);
      else if (item.path.toLocaleLowerCase().includes(needle)) pathed.push(item);
    }
    return [...named, ...pathed];
  }, [projects, projectQuery, workspacePath]);

  const proxySummary = useMemo(() => {
    if (account.proxyMode === "direct") return t("settings.openaiAccounts.proxyDirect");
    if (account.proxyMode === "manual") return t("settings.openaiAccounts.proxyOwn");
    return t("settings.openaiAccounts.proxySystem");
  }, [account.proxyMode, t]);

  async function pickCustomDirectory() {
    if (!window.eco?.chooseStartupScriptDirectory || busy || copying) return;
    setError("");
    try {
      const picked = await window.eco.chooseStartupScriptDirectory(
        workspacePath.trim() ? { defaultPath: workspacePath.trim() } : undefined,
      );
      if (picked) {
        setWorkspacePath(picked);
        setCopied(false);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  async function handleCopyCommand() {
    const api = window.eco;
    if (!api || !workspacePath.trim() || busy || copying) return;
    setError("");
    setCopying(true);
    try {
      const directory = workspacePath.trim();
      let command: string;
      if (provider === "codex") {
        command = await api.buildCodexTerminalCommand(account.id, directory);
      } else if (provider === "grok") {
        const result = await api.buildGrokTerminalCommand(account.id, directory);
        setUsesMoriProxyBridge(result.usesMoriProxyBridge);
        command = result.command;
      } else {
        const result = await api.buildAntigravityTerminalCommand(account.id, directory);
        setUsesMoriProxyBridge(result.usesMoriProxyBridge);
        command = result.command;
      }
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setCopying(false);
    }
  }

  async function handleLaunch() {
    const api = window.eco;
    if (!api || !workspacePath.trim() || !terminalId || busy || copying) return;
    setError("");
    setBusy(true);
    try {
      savePreferredTerminalId(terminalId);
      const request = { accountId: account.id, workspacePath: workspacePath.trim(), terminalId };
      if (provider === "codex") await api.openCodexTerminal(request);
      else if (provider === "grok") await api.openGrokTerminal(request);
      else await api.openAntigravityTerminal(request);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const canRun = Boolean(workspacePath.trim()) && !busy && !copying;

  return (
    <div className="settings-modal-backdrop">
      <button
        type="button"
        className="settings-modal-backdrop-close"
        aria-label={t("common.close")}
        disabled={busy}
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        className="settings-modal settings-modal-provider-editor codex-account-editor account-terminal-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !busy) {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="settings-modal-header">
          <h2 className="settings-modal-title" id={titleId}>
            {t("settings.openaiAccounts.openInTerminal")} · {account.name}
          </h2>
          <div className="settings-modal-header-actions">
            <button
              type="button"
              className="mcp-icon-button"
              aria-label={t("common.close")}
              disabled={busy}
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="settings-modal-body account-terminal-modal-body">
          {error ? (
            <div className="codex-account-sync-error" role="alert">
              <UserFacingErrorText error={error} />
            </div>
          ) : null}

          <section className="account-terminal-section">
            <div className="account-terminal-section-header">
              <span className="mcp-field-label">{zh ? "选择项目工作区" : "Workspace project"}</span>
              {window.eco?.chooseStartupScriptDirectory ? (
                <button
                  type="button"
                  className="account-terminal-browse-btn"
                  disabled={busy || copying}
                  onClick={() => void pickCustomDirectory()}
                >
                  <FolderOpen size={13} aria-hidden="true" />
                  {zh ? "其他目录…" : "Browse…"}
                </button>
              ) : null}
            </div>

            {projects.length > 5 ? (
              <div className="account-terminal-project-search">
                <Search size={13} aria-hidden="true" />
                <input
                  type="search"
                  className="mcp-field-input"
                  value={projectQuery}
                  placeholder={zh ? "搜索已有项目…" : "Search projects…"}
                  aria-label={zh ? "搜索已有项目" : "Search projects"}
                  onChange={(event) => setProjectQuery(event.target.value)}
                />
              </div>
            ) : null}

            {projectItems.length === 0 ? (
              <div className="account-terminal-empty-projects">
                <p>{zh ? "暂无已有项目，请点击右上角选择目录。" : "No projects yet. Choose a folder to continue."}</p>
              </div>
            ) : (
              <div
                className="account-terminal-project-list"
                role="listbox"
                aria-label={zh ? "项目列表" : "Projects"}
              >
                {projectItems.map((project) => {
                  const selected = project.path === workspacePath;
                  return (
                    <button
                      key={project.path}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`account-terminal-project-item${selected ? " is-selected" : ""}`}
                      disabled={busy || copying}
                      onClick={() => {
                        setWorkspacePath(project.path);
                        setCopied(false);
                        setError("");
                      }}
                    >
                      <Folder size={14} className="account-terminal-project-icon" aria-hidden="true" />
                      <span className="account-terminal-project-meta">
                        <strong title={project.name}>{project.name}</strong>
                        <span title={project.path}>{project.path}</span>
                      </span>
                      {selected ? <Check size={14} className="account-terminal-project-check" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="account-terminal-section">
            <span className="mcp-field-label">{zh ? "终端应用" : "Terminal app"}</span>
            {loadingTerminals ? (
              <div className="account-terminal-loading" role="status">
                <Loader2 size={14} className="mcp-spin" />
                <span>{t("common.loading")}</span>
              </div>
            ) : terminals.length === 0 ? (
              <p className="mcp-field-hint">
                {zh
                  ? "未检测到支持的自动启动终端应用，可点击下方「复制命令」在任意终端运行。"
                  : "No supported terminal apps were detected for direct launch. Use Copy command to run in your preferred terminal."}
              </p>
            ) : (
              <div
                className="account-terminal-app-grid"
                role="radiogroup"
                aria-label={zh ? "终端应用" : "Terminal app"}
              >
                {terminals.map((app) => {
                  const active = app.id === terminalId;
                  return (
                    <button
                      key={app.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`account-terminal-app-option${active ? " is-active" : ""}`}
                      disabled={busy || copying}
                      onClick={() => {
                        setTerminalId(app.id);
                        setError("");
                      }}
                    >
                      <Terminal size={14} aria-hidden="true" />
                      <span>{app.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <div className="account-terminal-info-box">
            <div className="account-terminal-info-row">
              <Globe2 size={13} aria-hidden="true" />
              <span>
                {provider === "codex"
                  ? t("settings.openaiAccounts.terminalProxy", { proxy: proxySummary })
                  : provider === "grok"
                    ? zh
                      ? `将使用该账号的独立凭证与代理（${proxySummary}）启动 grok，不影响本机 HOME 目录。`
                      : `Launches grok with this account’s isolated credentials and proxy (${proxySummary}) without modifying HOME.`
                    : zh
                      ? `将使用该账号的独立凭证与代理（${proxySummary}）启动 agy，不影响本机 HOME 目录。`
                      : `Launches agy with this account’s isolated credentials and proxy (${proxySummary}) without modifying HOME.`}
              </span>
            </div>
            {provider === "codex" ? (
              <p className="account-terminal-info-warning">{t("settings.openaiAccounts.terminalKeepMoriOpen")}</p>
            ) : usesMoriProxyBridge ? (
              <p className="account-terminal-info-warning">
                {zh
                  ? "该账号使用 SOCKS 代理，由 Mori 本地代理桥转发；终端会话期间需保持 Mori 运行。"
                  : "This account’s SOCKS proxy is forwarded through Mori’s local proxy bridge; keep Mori running while using this terminal."}
              </p>
            ) : null}
          </div>
        </div>

        <footer className="settings-modal-footer settings-modal-footer-split">
          <button
            type="button"
            className="settings-modal-cancel"
            disabled={busy}
            onClick={onClose}
          >
            {t("common.cancel")}
          </button>
          <div className="settings-modal-footer-actions">
            <button
              type="button"
              className="plan-button"
              disabled={!canRun}
              onClick={() => void handleCopyCommand()}
            >
              {copying ? <Loader2 size={14} className="mcp-spin" /> : copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? (zh ? "已复制命令" : "Copied") : zh ? "复制命令" : "Copy command"}
            </button>
            <button
              type="button"
              className="plan-button primary"
              disabled={!canRun || !terminalId || loadingTerminals}
              onClick={() => void handleLaunch()}
            >
              {busy ? <Loader2 size={14} className="mcp-spin" /> : <Terminal size={14} />}
              {zh ? "打开终端" : "Open terminal"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
