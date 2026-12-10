import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChannelChatSummary } from "../shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  type FeishuChannelConfig,
  type FeishuDirectMessageMode,
  type FeishuGroupScopeMode,
  type IMChannelPublicRecord,
  type OperatorChannelProcessingMode,
  type OperatorSnapshot,
  type OperatorTestChannelResult,
} from "../shared/im-operator";
import {
  SettingsButton,
  SettingsInput,
  SettingsSelect,
} from "./components/SettingsControls";
import { SettingsSection } from "./components/SettingsPage";
import { SettingsGroup, SettingsRow } from "./components/SettingsRow";
import { Switch } from "./components/Switch";

const FEISHU_CHANNEL_ID = "feishu:default";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

function readFeishuConfig(channel?: IMChannelPublicRecord): FeishuChannelConfig {
  const raw = (channel?.config ?? {}) as Record<string, unknown>;
  return {
    appId: typeof raw.appId === "string" ? raw.appId : DEFAULT_FEISHU_CHANNEL_CONFIG.appId,
    domain: raw.domain === "lark" ? "lark" : "feishu",
    processingMode: raw.processingMode === "active" ? "active" : "observe_only",
    groupScopeMode: raw.groupScopeMode === "all" ? "all" : "allowlist",
    allowedChatIds: Array.isArray(raw.allowedChatIds)
      ? raw.allowedChatIds.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      : [],
    groupRequireMention:
      typeof raw.groupRequireMention === "boolean"
        ? raw.groupRequireMention
        : DEFAULT_FEISHU_CHANNEL_CONFIG.groupRequireMention,
    directMessageMode:
      raw.directMessageMode === "all" ||
      raw.directMessageMode === "owner_only" ||
      raw.directMessageMode === "disabled"
        ? raw.directMessageMode
        : DEFAULT_FEISHU_CHANNEL_CONFIG.directMessageMode,
  };
}

const STATUS_LABELS: Record<string, string> = {
  connected: "长连接已建立",
  connecting: "正在连接…",
  reconnecting: "正在重连…",
  disconnected: "未连接",
  error: "连接异常",
};

export function MoriOperatorFeishuSettings() {
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [form, setForm] = useState<FeishuChannelConfig>(DEFAULT_FEISHU_CHANNEL_CONFIG);
  const [appSecret, setAppSecret] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const markDirty = useCallback((nextDirty: boolean) => {
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
  }, []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingChats, setLoadingChats] = useState(false);
  const [chats, setChats] = useState<ChannelChatSummary[]>([]);
  const [chatsLoadedOnce, setChatsLoadedOnce] = useState(false);
  const [manualChatId, setManualChatId] = useState("");
  const [testResult, setTestResult] = useState<OperatorTestChannelResult | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const feishuChannel = useMemo(
    () => snapshot?.channels.find((item) => item.id === FEISHU_CHANNEL_ID),
    [snapshot?.channels],
  );

  const loadSnapshot = useCallback(async (syncForm = false) => {
    setLoading(true);
    try {
      const next = await desktopApi().moriOperatorSnapshot();
      setSnapshot(next);
      const ch = next.channels.find((item) => item.id === FEISHU_CHANNEL_ID);
      if (syncForm || !dirtyRef.current) {
        setForm(readFeishuConfig(ch));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot(true);
    const off = desktopApi().onMoriOperatorChanged(() => {
      void loadSnapshot(false);
    });
    return off;
  }, [loadSnapshot]);

  const updateForm = <K extends keyof FeishuChannelConfig>(
    key: K,
    value: FeishuChannelConfig[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }));
    markDirty(true);
    setNotice("");
    setError("");
  };

  const toggleAllowedChat = (chatId: string) => {
    const trimmed = chatId.trim();
    if (!trimmed) return;
    setForm((current) => {
      const exists = current.allowedChatIds.includes(trimmed);
      const next = exists
        ? current.allowedChatIds.filter((id) => id !== trimmed)
        : [...current.allowedChatIds, trimmed];
      return { ...current, allowedChatIds: next };
    });
    markDirty(true);
    setNotice("");
    setError("");
  };

  const addManualChat = () => {
    const trimmed = manualChatId.trim();
    if (!trimmed) return;
    if (!form.allowedChatIds.includes(trimmed)) {
      updateForm("allowedChatIds", [...form.allowedChatIds, trimmed]);
    }
    setManualChatId("");
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await desktopApi().moriOperatorSaveChannel({
        channelId: FEISHU_CHANNEL_ID,
        config: form,
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
      });
      setAppSecret("");
      markDirty(false);
      setNotice("飞书配置已保存（密钥已加密写入系统安全存储，未明文留存）。");
      await loadSnapshot(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setError("");
    setTestResult(null);
    try {
      const trimmedAppId = form.appId.trim();
      const res = await desktopApi().moriOperatorTestChannel({
        channelId: FEISHU_CHANNEL_ID,
        ...(trimmedAppId ? { appId: trimmedAppId } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        domain: form.domain,
      });
      setTestResult(res);
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleLoadChats = async () => {
    setLoadingChats(true);
    setError("");
    try {
      const trimmedAppId = form.appId.trim();
      const list = await desktopApi().moriOperatorListChats({
        channelId: FEISHU_CHANNEL_ID,
        ...(trimmedAppId ? { appId: trimmedAppId } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        domain: form.domain,
      });
      setChats(list);
      setChatsLoadedOnce(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingChats(false);
    }
  };

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    setToggling(true);
    setError("");
    setNotice("");
    try {
      if (dirty || appSecret.trim()) {
        await desktopApi().moriOperatorSaveChannel({
          channelId: FEISHU_CHANNEL_ID,
          config: form,
          ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        });
        setAppSecret("");
        markDirty(false);
      }
      await desktopApi().moriOperatorToggleChannel({
        channelId: FEISHU_CHANNEL_ID,
        enabled: nextEnabled,
      });
      setNotice(nextEnabled ? "飞书通道已启动。" : "飞书通道已停用。");
      await loadSnapshot(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setToggling(false);
    }
  };

  const hasSavedSecret = feishuChannel?.hasSecret ?? false;
  const status = feishuChannel?.status ?? "disconnected";
  const enabled = feishuChannel?.enabled ?? false;
  const canQueryRemote = Boolean(form.appId.trim()) && (Boolean(appSecret.trim()) || hasSavedSecret);

  return (
    <div className="mori-operator-feishu-settings" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <SettingsSection
        className="mori-settings-section"
        title="飞书企业自建应用"
        description="使用官方 WebSocket 长连接（无需公网 Webhook）。建议首次测试先保持「仅允许白名单内的指定群」+「仅观察模式」，确认只捕获指定测试群后再逐步放开。"
      >
        {snapshot && !snapshot.secretStorageAvailable ? (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 12px",
              borderRadius: 8,
              background: "rgba(239, 68, 68, 0.12)",
              color: "#ef4444",
              fontSize: 13,
            }}
          >
            <AlertTriangle size={16} />
            <span>当前系统安全加密存储（safeStorage）不可用，Mori 拒绝明文保存 App Secret。</span>
          </div>
        ) : null}

        <SettingsGroup>
          <SettingsRow
            label="连接状态与开关"
            description={
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span className={`mori-status-pill ${status === "connected" ? "is-ready" : ""}`}>
                  {status === "connected" ? <Wifi size={12} /> : <WifiOff size={12} />}
                  <span style={{ marginLeft: 4 }}>{STATUS_LABELS[status] ?? status}</span>
                </span>
                {feishuChannel?.lastConnectedAt ? (
                  <small className="mori-muted">
                    最近连接：{new Date(feishuChannel.lastConnectedAt).toLocaleString("zh-CN")}
                  </small>
                ) : null}
              </span>
            }
            control={(controlProps) => (
              <Switch
                {...controlProps}
                checked={enabled}
                disabled={toggling || saving || (!enabled && !canQueryRemote)}
                onCheckedChange={(checked) => void handleToggleEnabled(checked)}
                aria-label="启用飞书长连接"
              />
            )}
          />

          <SettingsRow
            label="App ID"
            description="飞书开放平台应用凭证中的 App ID（例如 cli_xxx）。"
            control={(controlProps) => (
              <SettingsInput
                {...controlProps}
                value={form.appId}
                placeholder="cli_xxxxxxxxxxxxxxxx"
                onChange={(event) => updateForm("appId", event.target.value)}
              />
            )}
          />

          <SettingsRow
            label="App Secret（只写加密保存）"
            description={
              hasSavedSecret
                ? "已通过系统安全存储加密保存；留空表示保持原密钥不变，输入新值将覆盖。"
                : "仅写入本地系统钥匙串，前端与日志永不回显明文。"
            }
            control={(controlProps) => (
              <SettingsInput
                {...controlProps}
                type="password"
                autoComplete="off"
                value={appSecret}
                placeholder={hasSavedSecret ? "已安全保存密钥，留空保持不变" : "请输入 App Secret"}
                onChange={(event) => {
                  setAppSecret(event.target.value);
                  markDirty(true);
                  setNotice("");
                  setError("");
                }}
              />
            )}
          />

          <SettingsRow
            label="飞书站点"
            description="国内企业请选择飞书（feishu），海外企业请选择 Lark。"
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.domain}
                onChange={(event) =>
                  updateForm("domain", event.target.value === "lark" ? "lark" : "feishu")
                }
              >
                <option value="feishu">飞书（中国大陆 open.feishu.cn）</option>
                <option value="lark">Lark（国际 open.larksuite.com）</option>
              </SettingsSelect>
            )}
          />

          <SettingsRow
            label="处理模式"
            description={
              snapshot?.activePipelineReady
                ? "「仅观察模式」只入库与白盒展示，绝不发回复；切换「自动处理」前必须先配置第一关分诊模型。"
                : "当前自动处理管线（Batch 3 分诊引擎）尚未接入，仅可运行「仅观察模式」，绝不会自动回复任何消息。"
            }
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.processingMode}
                onChange={(event) =>
                  updateForm(
                    "processingMode",
                    event.target.value as OperatorChannelProcessingMode,
                  )
                }
              >
                <option value="observe_only">仅观察模式（安全：只采集与白名单验证，不发回复）</option>
                <option value="active">
                  自动处理模式（需配置第一关分诊模型{snapshot?.activePipelineReady ? "" : " · 待接入"}）
                </option>
              </SettingsSelect>
            )}
          />
        </SettingsGroup>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <SettingsButton
            variant="secondary"
            type="button"
            disabled={!canQueryRemote || testing}
            onClick={() => void handleTestConnection()}
          >
            {testing ? <LoaderCircle size={14} className="spinning" /> : <ShieldCheck size={14} />}
            <span>{testing ? "正在测试…" : "测试连接（只读）"}</span>
          </SettingsButton>
          <SettingsButton
            variant="primary"
            type="button"
            disabled={saving || loading || (!dirty && !appSecret.trim())}
            onClick={() => void handleSave()}
          >
            {saving ? <LoaderCircle size={14} className="spinning" /> : null}
            <span>{saving ? "正在保存…" : "保存飞书配置"}</span>
          </SettingsButton>
        </div>

        {testResult?.ok ? (
          <p
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              marginTop: 8,
              color: "#16a34a",
              fontSize: 13,
            }}
          >
            <CheckCircle2 size={15} />
            <span>
              {testResult.detail ?? "连接成功"}
              {testResult.botName ? ` · 机器人：${testResult.botName}` : ""}
              {testResult.botOpenId ? `（${testResult.botOpenId}）` : ""}
            </span>
          </p>
        ) : null}
      </SettingsSection>

      <SettingsSection
        className="mori-settings-section"
        title="首次测试安全门禁（群白名单与私聊范围）"
        description="非白名单群的消息将在入口直接拦截并标记为「非白名单群已忽略」，不会加表情、不会调模型、也不会发出任何回复。"
      >
        <SettingsGroup>
          <SettingsRow
            label="群聊接入范围"
            description="推荐保持「仅白名单指定群」，避免影响其他生产群或客户群。"
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.groupScopeMode}
                onChange={(event) =>
                  updateForm("groupScopeMode", event.target.value as FeishuGroupScopeMode)
                }
              >
                <option value="allowlist">仅允许白名单内的指定群（推荐）</option>
                <option value="all">允许所有机器人已加入的群</option>
              </SettingsSelect>
            )}
          />

          <SettingsRow
            label="群聊要求 @机器人"
            description="开启后，白名单群内未 @机器人 的普通聊天将被直接忽略。"
            control={(controlProps) => (
              <Switch
                {...controlProps}
                checked={form.groupRequireMention}
                onCheckedChange={(checked) => updateForm("groupRequireMention", checked)}
                aria-label="群聊要求 @机器人"
              />
            )}
          />

          <SettingsRow
            label="私聊接入范围"
            description="建议先设为「仅允许主人私聊」或「禁止所有私聊」进行测试。"
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.directMessageMode}
                onChange={(event) =>
                  updateForm("directMessageMode", event.target.value as FeishuDirectMessageMode)
                }
              >
                <option value="owner_only">仅允许主人私聊（默认）</option>
                <option value="disabled">禁止所有私聊</option>
                <option value="all">允许所有私聊</option>
              </SettingsSelect>
            )}
          />
        </SettingsGroup>

        {form.groupScopeMode === "allowlist" ? (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 10,
              border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div>
                <strong style={{ fontSize: 13 }}>
                  已选白名单群（{form.allowedChatIds.length}）
                </strong>
                <p className="mori-muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
                  点击下方按钮只读拉取机器人已加入的群聊，勾选你想测试的那 1 个群，然后点击上方「保存飞书配置」。
                </p>
              </div>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={!canQueryRemote || loadingChats}
                onClick={() => void handleLoadChats()}
              >
                {loadingChats ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
                <span>{loadingChats ? "拉取中…" : "加载群列表（只读）"}</span>
              </SettingsButton>
            </div>

            {chatsLoadedOnce && chats.length === 0 ? (
              <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                未查到机器人已加入的任何群聊（请先在飞书中把机器人拉入测试群，并确认已授予 im:chat:readonly 权限）。
              </p>
            ) : null}

            {chats.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
                {chats.map((chat) => {
                  const checked = form.allowedChatIds.includes(chat.chatId);
                  return (
                    <label
                      key={chat.chatId}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 10px",
                        borderRadius: 8,
                        cursor: "pointer",
                        background: checked ? "rgba(59, 130, 246, 0.1)" : "transparent",
                        border: "1px solid var(--border-subtle, rgba(128,128,128,0.18))",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAllowedChat(chat.chatId)}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 13 }}>{chat.name || "未命名群"}</strong>
                          <span
                            style={{
                              fontSize: 11,
                              padding: "1px 6px",
                              borderRadius: 999,
                              background: chat.isExternal
                                ? "rgba(245, 158, 11, 0.16)"
                                : "rgba(34, 197, 94, 0.14)",
                              color: chat.isExternal ? "#d97706" : "#16a34a",
                            }}
                          >
                            {chat.isExternal ? "外部群" : "内部群"}
                          </span>
                          {chat.memberCount !== undefined ? (
                            <small className="mori-muted">{chat.memberCount} 人</small>
                          ) : null}
                        </div>
                        <small className="mori-muted" style={{ fontFamily: "monospace", fontSize: 11 }}>
                          {chat.chatId}
                        </small>
                      </div>
                    </label>
                  );
                })}
              </div>
            ) : null}

            {form.allowedChatIds.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {form.allowedChatIds.map((chatId) => {
                  const matched = chats.find((item) => item.chatId === chatId);
                  return (
                    <span
                      key={chatId}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "3px 8px",
                        borderRadius: 999,
                        fontSize: 12,
                        background: "rgba(59, 130, 246, 0.12)",
                      }}
                    >
                      <span>{matched ? `${matched.name} (${chatId})` : chatId}</span>
                      <button
                        type="button"
                        onClick={() => toggleAllowedChat(chatId)}
                        style={{
                          border: "none",
                          background: "transparent",
                          cursor: "pointer",
                          color: "inherit",
                          padding: 0,
                        }}
                        aria-label={`移除白名单群 ${chatId}`}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="mori-muted" style={{ margin: 0, fontSize: 12 }}>
                当前白名单为空：开启后所有群聊消息都将被安全拦截（适合先验证连接状态，再勾选测试群）。
              </p>
            )}

            <div style={{ display: "flex", gap: 8 }}>
              <SettingsInput
                value={manualChatId}
                placeholder="也可手动粘贴飞书群 chat_id（如 oc_xxx）"
                onChange={(event) => setManualChatId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addManualChat();
                  }
                }}
              />
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={!manualChatId.trim()}
                onClick={addManualChat}
              >
                添加
              </SettingsButton>
            </div>
          </div>
        ) : null}
      </SettingsSection>

      {feishuChannel?.lastError ? (
        <p role="alert" className="mori-error">
          最近通道错误：{feishuChannel.lastError}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mori-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" style={{ color: "#16a34a", fontSize: 13, margin: 0 }}>
          {notice}
        </p>
      ) : null}
    </div>
  );
}
