import { UserFacingErrorText } from "./UserFacingErrorText";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Cloud,
  Copy,
  FileUp,
  History,
  Link2,
  LockKeyhole,
  Network,
  QrCode,
  RefreshCw,
  RotateCcw,
  Share2,
  Wifi,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  formatShareSize,
  generateSharePassword,
  type ShareItem,
  type ShareNetworks,
  type ShareChannel,
  type ShareSource,
} from "../shared/file-share";
import { formatIpcInvokeError } from "./AppMessage";
import { copyTextToClipboard } from "./clipboard";
import { Switch } from "./components/Switch";
import { CustomSelect } from "./components/CustomSelect";
import { MaterialFileIcon } from "./MaterialFileIcon";
import "./file-share.css";

type Target = { path?: string; root?: string; review?: boolean; id?: string };
export function showShares(target: Target = {}) {
  window.dispatchEvent(new CustomEvent("mori-file-share", { detail: target }));
}
/** Opening the dialog leaves the current task tab and browser guest intact. */
export function FileShareToolButton({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <button type="button" disabled={disabled} aria-haspopup="dialog" onClick={() => showShares()}>
      <Share2 size={17} aria-hidden />
      <span>{t("fileShare.title")}</span>
    </button>
  );
}

export function FileShareHost() {
  const [target, set] = useState<Target>();
  useEffect(() => {
    function open(e: Event) {
      set((e as CustomEvent<Target>).detail);
    }
    window.addEventListener("mori-file-share", open);
    const unsubscribe = window.eco?.onFileShareChanged?.((id) => {
      if (id) set({ id });
    });
    return () => {
      unsubscribe?.();
      window.removeEventListener("mori-file-share", open);
    };
  }, []);
  return target
    ? createPortal(
        <Panel key={JSON.stringify(target)} target={target} close={() => set(undefined)} />,
        document.body,
      )
    : null;
}
export function ShareAction({
  path,
  root,
  review = false,
  menu = false,
  done,
  disabled = false,
}: {
  path: string;
  root: string;
  review?: boolean;
  menu?: boolean;
  done?: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const label = t(review ? "share.worktree" : "share.file");
  return (
    <button
      type="button"
      title={disabled ? t("share.unavailable") : label}
      disabled={disabled}
      className={menu ? "workspace-diff-context-menu-item" : "workspace-file-header__action-btn share-action"}
      role={menu ? "menuitem" : undefined}
      aria-label={label}
      onClick={() => {
        done?.();
        showShares({ path, root, review });
      }}
    >
      <Share2 size={14} aria-hidden />
      {menu || review ? label : null}
    </button>
  );
}
function Panel({ target, close }: { target: Target; close: () => void }) {
  const { t, i18n } = useTranslation();
  const zh = i18n.language.startsWith("zh");
  const tr = (cn: string, en: string) => (zh ? cn : en);
  const ref = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState<ShareSource>();
  const [items, setItems] = useState<ShareItem[]>([]);
  const [net, setNet] = useState<ShareNetworks>();
  const [channel, setChannel] = useState<ShareChannel>("lan");
  const [host, setHost] = useState("");
  const [seconds, setSeconds] = useState(3600);
  const [restore, setRestore] = useState(false);
  const [password, setPassword] = useState("");
  const [focused, focus] = useState(target.id);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [passwordEnabled, setPasswordEnabled] = useState(false);
  const [copied, mark] = useState("");
  const clearCopy = useRef<number | undefined>(undefined);
  function togglePassword(enabled: boolean) {
    setPasswordEnabled(enabled);
    setPassword(enabled ? generateSharePassword() : "");
  }
  const [history, setHistory] = useState(false);
  const api = window.eco!;
  const labels = { lan: tr("局域网", "LAN"), tailscale: "Tailscale", supabase: "Supabase" };
  const states = {
    active: tr("分享中", "Active"),
    paused: tr("暂停", "Paused"),
    failed: tr("失败", "Failed"),
    stopped: tr("已停止", "Stopped"),
    expired: tr("已过期", "Expired"),
    uploading: tr("上传中", "Uploading"),
  };
  const detail = items.find((item) => item.id === focused);
  const addresses = net?.addresses.filter((a) => a.channel === channel) ?? [];
  const selected = addresses.find((a) => a.host === host)?.host ?? addresses[0]?.host ?? "";
  const isCloud = channel === "supabase";
  async function refresh() {
    const result = await api.fileShare({ action: "list" });
    setItems(result.items);
    if (result.error) fail(result.error);
  }
  async function run(fn: () => Promise<void>) {
    fail("");
    wait(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      fail(formatIpcInvokeError(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (!api?.fileShare) {
      fail(t("fileBrowser.apiUnavailable"));
      return () => dialog.close();
    }
    void run(async () => {
      if (target.path)
        setSource(
          await api.fileShare({
            action: "inspect",
            path: target.path,
            ...(target.root ? { root: target.root } : {}),
          }),
        );
    });
    const timer = setInterval(() => void refresh().catch((e) => fail(formatIpcInvokeError(e))), 1000);
    return () => {
      clearInterval(timer);
      window.clearTimeout(clearCopy.current);
      dialog.close();
    };
  }, []);
  useEffect(() => {
    if (source)
      void api
        .fileShare({ action: "networks" })
        .then(setNet)
        .catch((e) => fail(formatIpcInvokeError(e)));
  }, [source]);
  useEffect(() => {
    if (!focused) return;
    let valid = true;
    void api
      .fileShare({ action: "secret", id: focused })
      .then((secret) => {
        if (valid) setPassword(secret);
      })
      .catch((e) => fail(formatIpcInvokeError(e)));
    return () => {
      valid = false;
    };
  }, [focused]);
  function back() {
    setSource(undefined);
    focus(undefined);
    togglePassword(false);
    setHost("");
    setChannel("lan");
    fail("");
    mark("");
  }
  function copy(text: string, key: string) {
    void run(async () => {
      if (!(await copyTextToClipboard(text))) throw Error(tr("复制失败", "Copy failed"));
      mark(key);
      window.clearTimeout(clearCopy.current);
      clearCopy.current = window.setTimeout(() => mark(""), 1800);
    });
  }
  function stop(item: ShareItem) {
    void run(async () => {
      await api.fileShare({ action: "stop", id: item.id });
      back();
    });
  }
  const live = (item: ShareItem) => item.state === "active" || item.state === "uploading";
  const visible = items.filter((item) => live(item) !== history);
  const nativeLogin = detail?.channel === "supabase" && detail.protected && !detail.url.includes("?page=");
  const upload = items.find((i) => i.state === "uploading" && i.name === source?.name);
  const channels = { lan: Wifi, tailscale: Network, supabase: Cloud };
  const remaining = (item: ShareItem) => {
    const secondsLeft = Math.max(0, Math.ceil((item.expires - Date.now()) / 1000));
    const minutes = Math.ceil(secondsLeft / 60);
    const hours = Math.floor(minutes / 60);
    if (secondsLeft < 60) return tr(`剩余 ${secondsLeft} 秒`, `${secondsLeft}s left`);
    if (minutes < 60) return tr(`剩余 ${minutes} 分钟`, `${minutes}m left`);
    if (hours < 24) {
      const rest = minutes % 60;
      return tr(
        `剩余 ${hours} 小时${rest ? " " + rest + " 分" : ""}`,
        `${hours}h${rest ? " " + rest + "m" : ""} left`,
      );
    }
    const days = Math.floor(hours / 24);
    const rest = hours % 24;
    return tr(
      `剩余 ${days} 天${rest ? " " + rest + " 小时" : ""}`,
      `${days}d${rest ? " " + rest + "h" : ""} left`,
    );
  };
  function fileInfo(file: ShareItem | ShareSource) {
    const dot = file.name.lastIndexOf(".");
    const split = dot > 0 && file.name.length - dot <= 12 ? dot : file.name.length;
    return (
      <div className="share-file">
        <span className="share-file-icon">
          <MaterialFileIcon path={file.name} size={26} />
        </span>
        <div>
          <strong title={file.name}>
            <span>{file.name.slice(0, split)}</span>
            {file.name.slice(split)}
          </strong>
          <small>
            {formatShareSize(file.size)}
            <span>·</span>
            {"path" in file ? (
              <bdi title={file.path} dir="auto">
                {file.path}
              </bdi>
            ) : (
              <>
                {labels[file.channel]}
                {file.protected && (
                  <LockKeyhole size={12} aria-label={tr("需要访问密码", "Password protected")} />
                )}
              </>
            )}
          </small>
        </div>
      </div>
    );
  }
  function transfer(item: ShareItem) {
    if (item.state !== "uploading" && !item.bytes) return null;
    return (
      <div className="share-progress">
        <small>
          {item.state === "uploading" ? tr("正在上传", "Uploading") : tr("已传输", "Transferred")}{" "}
          {formatShareSize(item.bytes ?? 0)} / {formatShareSize(item.size)}
        </small>
        <progress value={item.bytes ?? 0} max={item.size || 1} />
      </div>
    );
  }
  const title = source
    ? tr("新建分享", "New share")
    : focused
      ? tr("分享详情", "Share details")
      : t("fileShare.title");
  const needsPassword = passwordEnabled && !password.trim();
  return (
    <dialog
      className="file-share"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        {(source || focused) && (
          <button
            type="button"
            className="share-icon"
            onClick={back}
            disabled={busy}
            aria-label={tr("返回", "Back")}
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <h2>{title}</h2>
        <button type="button" className="share-icon" onClick={close} aria-label={t("common.close")}>
          <X size={17} />
        </button>
      </header>
      {error && (
        <div role="alert">
          <CircleAlert size={15} />
          <UserFacingErrorText error={error} />
        </div>
      )}
      {source ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || needsPassword || (!isCloud && !selected)) return;
            void run(async () => {
              const item = await api.fileShare({
                action: "create",
                input: { channel, source, host: selected, seconds, password, restore },
              });
              setItems((prev) => [item, ...prev.filter((row) => row.id !== item.id)]);
              setSource(undefined);
              focus(item.id);
            });
          }}
        >
          {fileInfo(source)}
          {target.review && (
            <p className="share-note">
              {tr(
                "分享已保存的完整工作区文件，不包含未保存的编辑、补丁或历史版本。",
                "Shares the saved working tree file. Excludes unsaved edits, patches and historical versions.",
              )}
            </p>
          )}
          <fieldset disabled={busy}>
            <div className="share-channels" role="group" aria-label={tr("分享方式", "Share via")}>
              {(["lan", "tailscale", "supabase"] as const).map((c) => {
                const Icon = channels[c];
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={channel === c}
                    onClick={() => {
                      if (c !== channel) fail("");
                      setChannel(c);
                      setHost("");
                      if (c === "supabase" && channel !== c && !password) togglePassword(true);
                    }}
                  >
                    <Icon size={15} />
                    {labels[c]}
                  </button>
                );
              })}
            </div>
            <p className="share-note">
              {isCloud
                ? tr(
                    "上传独立副本到 Supabase，电脑离线后仍可下载。",
                    "Uploads a copy to Supabase. Available when this computer is offline.",
                  )
                : channel === "lan"
                  ? tr(
                      "文件和密码通过 HTTP 明文传输。请仅在可信局域网使用，并保持电脑在线。",
                      "HTTP sends files and passwords in cleartext. Use a trusted LAN and keep this computer online.",
                    )
                  : tr(
                      "接收设备需能访问此 Tailscale 网络，电脑需保持在线。",
                      "Requires access to this tailnet. Keep this computer online.",
                    )}
            </p>
            {!isCloud &&
              (addresses.length ? (
                <label className="share-setting">
                  <span>
                    <Network size={15} />
                    {tr("网络接口", "Interface")}
                  </span>
                  <CustomSelect placement="auto" menuAlign="end" value={selected} onChange={(e) => setHost(e.target.value)}>
                    {addresses.map((a) => (
                      <option key={a.host} value={a.host}>
                        {a.label}
                      </option>
                    ))}
                  </CustomSelect>
                </label>
              ) : (
                <div className="share-missing" role="status">
                  {!net
                    ? tr("正在查找网络…", "Finding networks…")
                    : channel === "tailscale"
                      ? net.tailError
                      : tr("未找到局域网 IPv4 地址", "No LAN IPv4 address")}
                </div>
              ))}
            <label className="share-setting">
              <span>
                <Clock3 size={15} />
                {tr("有效期", "Expires in")}
              </span>
              <CustomSelect placement="auto" menuAlign="end" value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
                {[600, 3600, 86400, 604800].map((n, i) => (
                  <option key={n} value={n}>
                    {
                      (zh
                        ? ["10 分钟", "1 小时", "24 小时", "7 天"]
                        : ["10 minutes", "1 hour", "24 hours", "7 days"])[i]
                    }
                  </option>
                ))}
              </CustomSelect>
            </label>
            <div className="share-setting">
              <span>
                <LockKeyhole size={15} />
                {tr("访问密码", "Password")}
              </span>
              <Switch
                size="sm"
                aria-label={tr("访问密码", "Password")}
                checked={passwordEnabled}
                onCheckedChange={togglePassword}
              />
            </div>
            {passwordEnabled && (
              <div className="share-field">
                <input
                  value={password}
                  required
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={128}
                  aria-label={tr("自定义密码", "Custom password")}
                  placeholder={tr("输入密码或随机生成", "Enter or generate a password")}
                />
                <button
                  type="button"
                  className="share-icon"
                  title={tr("随机密码", "Generate password")}
                  aria-label={tr("随机密码", "Generate password")}
                  onClick={() => setPassword(generateSharePassword())}
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            )}
            {!isCloud && (
              <div className="share-setting">
                <span>
                  <RotateCcw size={15} />
                  {tr("重启后恢复分享", "Restore on restart")}
                </span>
                <Switch
                  size="sm"
                  aria-label={tr("重启后恢复分享", "Restore on restart")}
                  checked={restore}
                  onCheckedChange={setRestore}
                />
              </div>
            )}
            {(isCloud || restore) && (
              <p className="share-note">
                {tr(
                  "使用系统密钥存储加密保存分享记录。",
                  "Share records are encrypted using the system keyring.",
                )}
              </p>
            )}
            {!upload && (
              <button
                type="submit"
                className="share-primary"
                disabled={needsPassword || (!isCloud && !selected)}
              >
                <QrCode size={16} />
                {busy ? tr("正在创建…", "Creating…") : tr("创建分享", "Create share")}
              </button>
            )}
          </fieldset>
          {upload && (
            <>
              {transfer(upload)}
              <button
                type="button"
                className="share-stop"
                onClick={() =>
                  void api
                    .fileShare({ action: "stop", id: upload.id })
                    .catch((e) => fail(formatIpcInvokeError(e)))
                }
              >
                {tr("取消上传", "Cancel upload")}
              </button>
            </>
          )}
        </form>
      ) : detail ? (
        <section className="share-details">
          {fileInfo(detail)}
          {detail.state === "active" ? (
            <>
              <div className="share-scan">
                <QRCodeSVG
                  className="share-qr"
                  size={180}
                  marginSize={4}
                  value={detail.url}
                  title={tr("下载二维码", "Download QR code")}
                />
                <div>
                  <span className="share-live">{states.active}</span>
                  <h3>{tr("手机扫码下载", "Scan to download")}</h3>
                  <small title={new Date(detail.expires).toLocaleString()}>{remaining(detail)}</small>
                  {password && (
                    <button
                      type="button"
                      className="share-code"
                      onClick={() => copy(password, "password")}
                      title={tr("复制密码", "Copy password")}
                    >
                      <LockKeyhole size={13} />
                      <code>{password}</code>
                      {copied === "password" ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  )}
                  {nativeLogin && <small>{tr("用户名填 Mori", "Username: Mori")}</small>}
                </div>
              </div>
              <div className="share-field">
                <Link2 size={15} />
                <input
                  aria-label={tr("下载链接", "Download link")}
                  readOnly
                  value={detail.url}
                  onFocus={(e) => e.target.select()}
                />
                <button type="button" className="share-copy" onClick={() => copy(detail.url, "link")}>
                  {copied === "link" ? <Check size={14} /> : <Copy size={14} />}
                  {copied === "link" ? tr("已复制", "Copied") : tr("复制链接", "Copy link")}
                </button>
              </div>
            </>
          ) : (
            <p className="share-note">{states[detail.state]}</p>
          )}
          {transfer(detail)}
          {detail.detail && <p className="share-note">{detail.detail}</p>}
          {live(detail) && (
            <footer>
              <button type="button" className="share-stop" disabled={busy} onClick={() => stop(detail)}>
                {detail.state === "uploading"
                  ? tr("取消上传", "Cancel upload")
                  : tr("停止分享", "Stop sharing")}
              </button>
              {detail.state === "active" && (
                <button
                  type="button"
                  className="share-primary"
                  onClick={() =>
                    copy(
                      [
                        detail.name,
                        detail.url,
                        nativeLogin ? tr("用户名 Mori", "Username Mori") : "",
                        new Date(detail.expires).toLocaleString(),
                      ]
                        .filter(Boolean)
                        .join("\n"),
                      "details",
                    )
                  }
                  title={tr("不含访问密码", "Excludes the password")}
                >
                  {copied === "details" ? <Check size={15} /> : <Copy size={15} />}
                  {copied === "details" ? tr("已复制", "Copied") : tr("复制分享信息", "Copy details")}
                </button>
              )}
            </footer>
          )}
        </section>
      ) : focused ? (
        <div className="share-empty">{tr("正在读取分享…", "Loading share…")}</div>
      ) : (
        <section>
          <button
            type="button"
            disabled={busy}
            className="share-drop"
            data-dragging={dragging}
            onClick={() => void run(async () => setSource(await api.fileShare({ action: "pick" })))}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragging(false);
              const files = e.dataTransfer.files;
              if (files.length !== 1 || !files[0]) return fail(tr("请拖入一个文件", "Drop a single file"));
              const path = api.getPathForFile(files[0]);
              void run(async () => setSource(await api.fileShare({ action: "inspect", path })));
            }}
          >
            <span className="share-art" aria-hidden>
              <FileUp size={29} strokeWidth={1.65} />
            </span>
            <strong>
              {dragging ? (
                tr("松开以选择文件", "Drop to select")
              ) : (
                <>
                  {tr("拖入文件，或", "Drop a file or ")}
                  <span>{tr("点击选择", "browse")}</span>
                </>
              )}
            </strong>
            <small>
              {tr("通过局域网、Tailscale 或 Supabase 分享", "Share via LAN, Tailscale or Supabase")}
            </small>
          </button>
          <div className="share-tabs">
            <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>
              {tr("分享中", "Active")}
              <span>{items.filter(live).length}</span>
            </button>
            <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>
              {tr("历史记录", "History")}
            </button>
          </div>
          {visible.length ? (
            <div className="share-list">
              {visible.map((item) => (
                <button type="button" key={item.id} className="share-item" onClick={() => focus(item.id)}>
                  {fileInfo(item)}
                  <small className={item.state === "active" ? "share-live" : undefined}>
                    {item.state === "active" ? remaining(item) : states[item.state]}
                  </small>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          ) : (
            <div className="share-empty">
              {history ? <History size={22} /> : <QrCode size={23} />}
              {history
                ? tr("暂无分享记录", "No share history")
                : tr("暂无正在分享的文件", "No active shares")}
            </div>
          )}
        </section>
      )}
    </dialog>
  );
}

export function ThreadShares({ threadId }: { threadId: string }) {
  const [rows, setRows] = useState<ShareItem[]>([]);
  const { t } = useTranslation();
  useEffect(() => {
    const bridge = window.eco;
    if (!bridge?.onFileShareChanged) return;
    let valid = true;
    const reload = () =>
      void bridge
        .fileShare({ action: "list" })
        .then((result) => {
          if (valid)
            setRows(result.items.filter((item) => item.threadId === threadId && item.state === "active"));
        })
        .catch((e) => console.error("File share list unavailable", e));
    reload();
    const unsubscribe = bridge.onFileShareChanged(reload);
    return () => {
      valid = false;
      unsubscribe();
    };
  }, [threadId]);
  useEffect(() => {
    if (!rows.length) return;
    const timer = setTimeout(
      () => setRows((prev) => prev.filter((i) => i.expires > Date.now())),
      Math.max(0, Math.min(...rows.map((i) => i.expires)) - Date.now()) + 10,
    );
    return () => clearTimeout(timer);
  }, [rows]);
  return rows.length ? (
    <div className="thread-shares">
      {rows.map((item) => (
        <button type="button" key={item.id} onClick={() => showShares({ id: item.id })}>
          <QRCodeSVG value={item.url} size={52} marginSize={3} />
          <span>
            {t("fileShare.title")} · {item.name}
          </span>
        </button>
      ))}
    </div>
  ) : null;
}
