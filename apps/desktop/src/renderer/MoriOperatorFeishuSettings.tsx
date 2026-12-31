import { UserFacingErrorText } from "./UserFacingErrorText";
import {i18n} from "./i18n";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { ChannelChatSummary } from "../shared/im-channel";
import {
  DEFAULT_FEISHU_CHANNEL_CONFIG,
  type FeishuChannelConfig,
  type FeishuDirectMessageMode,
  type FeishuGroupScopeMode,
  type OperatorChannelProcessingMode,
  type OperatorSnapshot,
  type OperatorTestChannelResult,
} from "../shared/im-operator";
import {
  type AssistantKind,
  defaultFeishuChannelIdForAssistant,
} from "../shared/mori-assistants";
import { readFeishuChannelConfig } from "../shared/operator-setup-readiness";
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
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const readFeishuConfig = readFeishuChannelConfig;

const STATUS_LABELS: Record<string, string> = {
  connected: "长连接已建立",
  connecting: "正在连接…",
  reconnecting: "正在重连…",
  disconnected: "未连接",
  error: "连接异常",
};

/** Imperative handle so the shared settings save bar can drive this tab's form. */
export interface FeishuSettingsHandle {
  save: () => Promise<boolean>;
  discard: () => void;
}

interface MoriOperatorFeishuSettingsProps {
  assistantId?: string;
  assistantKind?: AssistantKind;
  disabled?: boolean;
  /** Lets the save bar light up 保存设置 while this tab has unsaved edits. */
  onStateChange?: (state: { canSave: boolean; saving: boolean }) => void;
}

export const MoriOperatorFeishuSettings = forwardRef<
  FeishuSettingsHandle,
  MoriOperatorFeishuSettingsProps
>(function MoriOperatorFeishuSettings({ assistantId, assistantKind, disabled, onStateChange }, ref) {
  const channelId = useMemo(
    () => (assistantId ? defaultFeishuChannelIdForAssistant(assistantId) : FEISHU_CHANNEL_ID),
    [assistantId],
  );
  const isPersonal = assistantKind === "personal" || assistantId === "personal";
  const [snapshot, setSnapshot] = useState<OperatorSnapshot>();
  const [form, setForm] = useState<FeishuChannelConfig>(DEFAULT_FEISHU_CHANNEL_CONFIG);
  const [appSecret, setAppSecret] = useState("");
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const markDirty = useCallback((nextDirty: boolean) => {
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
  }, []);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingChats, setLoadingChats] = useState(false);
  const chatListRequest = useRef(0);
  const [chats, setChats] = useState<ChannelChatSummary[]>([]);
  const [chatsLoadedOnce, setChatsLoadedOnce] = useState(false);
  const [manualChatId, setManualChatId] = useState("");
  const [testResult, setTestResult] = useState<OperatorTestChannelResult | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const feishuChannel = useMemo(
    () =>
      snapshot?.channels.find((item) => item.id === channelId) ??
      snapshot?.channels.find((item) => item.platform === "feishu"),
    [snapshot?.channels, channelId],
  );

  const loadSnapshot = useCallback(async (syncForm = false) => {
    try {
      const next = await desktopApi().moriOperatorSnapshot(assistantId);
      setSnapshot(next);
      const ch =
        next.channels.find((item) => item.id === channelId) ??
        next.channels.find((item) => item.platform === "feishu");
      if (syncForm || !dirtyRef.current) {
        setForm(readFeishuConfig(ch));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [assistantId, channelId]);

  useEffect(() => {
    markDirty(false);
    setAppSecret("");
    setTestResult(null);
    void loadSnapshot(true);
    const off = desktopApi().onMoriOperatorChanged((changedId) => {
      if (!changedId || !assistantId || changedId === assistantId) {
        void loadSnapshot(false);
      }
    });
    return off;
  }, [loadSnapshot, assistantId, markDirty]);

  const resetChatList = () => {
    chatListRequest.current += 1;
    setLoadingChats(false);
    setChats([]);
    setChatsLoadedOnce(false);
  };

  const updateForm = <K extends keyof FeishuChannelConfig>(
    key: K,
    value: FeishuChannelConfig[K],
  ) => {
    if (key === "appId" || key === "domain") resetChatList();
    setForm((current) => ({ ...current, [key]: value }));
    markDirty(true);
    setNotice("");
    setError("");
  };

  const toggleAllowedChat = (chatId: string, name?: string) => {
    const trimmed = chatId.trim();
    if (!trimmed) return;
    setForm((current) => {
      const names = { ...(current.allowedChatNames ?? {}) };
      if (current.allowedChatIds.includes(trimmed)) {
        delete names[trimmed];
        return {
          ...current,
          allowedChatIds: current.allowedChatIds.filter((id) => id !== trimmed),
          allowedChatNames: names,
        };
      }
      const label = (name ?? "").trim();
      if (label) names[trimmed] = label;
      return {
        ...current,
        allowedChatIds: [...current.allowedChatIds, trimmed],
        allowedChatNames: names,
      };
    });
    markDirty(true);
    setNotice("");
    setError("");
  };

  const addManualChat = () => {
    const trimmed = manualChatId.trim();
    if (!trimmed) return;
    if (!form.allowedChatIds.includes(trimmed)) {
      // No name is known for a hand-typed id; the chip falls back to showing the id.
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
        channelId,
        config: isPersonal
          ? { ...form, directMessageMode: "owner_only", groupScopeMode: "allowlist", allowedChatIds: [] }
          : form,
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
      }, assistantId);
      setAppSecret("");
      markDirty(false);
      setNotice(moriOperatorUiText("飞书配置已保存。"));
      await loadSnapshot(true);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    resetChatList();
    setAppSecret("");
    markDirty(false);
    setError("");
    setNotice("");
    void loadSnapshot(true);
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setError("");
    setTestResult(null);
    try {
      const trimmedAppId = form.appId.trim();
      const res = await desktopApi().moriOperatorTestChannel({
        channelId,
        ...(trimmedAppId ? { appId: trimmedAppId } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        domain: form.domain,
      }, assistantId);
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
    const request = ++chatListRequest.current;
    setLoadingChats(true);
    setError("");
    try {
      const trimmedAppId = form.appId.trim();
      const trimmedSecret = appSecret.trim();
      const savedConfig = readFeishuConfig(feishuChannel);
      const hasDraftCredentials =
        trimmedAppId !== savedConfig.appId || form.domain !== savedConfig.domain || Boolean(trimmedSecret);
      const list = await desktopApi().moriOperatorListChats({
        channelId,
        ...(hasDraftCredentials
          ? {
              appId: trimmedAppId,
              domain: form.domain,
              ...(trimmedSecret ? { appSecret: trimmedSecret } : {}),
            }
          : {}),
      }, assistantId);
      if (request === chatListRequest.current) {
        setChats(list);
        setChatsLoadedOnce(true);
      }
    } catch (err) {
      if (request === chatListRequest.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (request === chatListRequest.current) setLoadingChats(false);
    }
  };

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    setToggling(true);
    setError("");
    setNotice("");
    try {
      if (dirty || appSecret.trim()) {
        await desktopApi().moriOperatorSaveChannel({
          channelId,
          config: isPersonal
            ? { ...form, directMessageMode: "owner_only", groupScopeMode: "allowlist", allowedChatIds: [] }
            : form,
          ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        }, assistantId);
        setAppSecret("");
        markDirty(false);
      }
      if (nextEnabled && snapshot && !snapshot.activation?.enabled) {
        await desktopApi().moriOperatorSetActivation(
          { enabled: true, enabledPlatforms: ["feishu"] },
          assistantId,
        );
      }
      await desktopApi().moriOperatorToggleChannel({
        channelId,
        enabled: nextEnabled,
      }, assistantId);
      setNotice(nextEnabled ? moriOperatorUiText("飞书通道已启动。") : moriOperatorUiText("飞书通道已停用。"));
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
  const canSave = dirty || Boolean(appSecret.trim());

  useImperativeHandle(ref, () => ({ save: handleSave, discard: handleDiscard }));
  useEffect(() => {
    onStateChange?.({ canSave, saving: saving || toggling });
  }, [canSave, saving, toggling, onStateChange]);

  return (
    <fieldset
      className="mori-operator-feishu-settings"
      disabled={disabled || saving || toggling || !snapshot}
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      <SettingsSection
        className="mori-settings-section"
        title={isPersonal ? moriOperatorUiText("个人飞书私聊") : moriOperatorUiText("工作伙伴飞书应用")}
        description={
          isPersonal
            ? moriOperatorUiText("绑定你的个人飞书应用后，可在飞书里直接私聊个人助理。仅回复你本人发来的私聊消息，不接收群聊和他人消息（请使用与工作伙伴不同的飞书应用）。")
            : moriOperatorUiText("通过飞书长连接收发消息，无需公网地址。每个工作伙伴需绑定各自独立的飞书应用，可拉入同一个飞书群协作。")
        }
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
            <span>{moriOperatorUiText("系统安全存储不可用，Mori 拒绝明文保存 App Secret。")}</span>
          </div>
        ) : null}

        <SettingsGroup>
          <SettingsRow
            label={moriOperatorUiText("连接状态与开关")}
            description={
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <span className={`mori-status-pill ${status === "connected" ? "is-ready" : ""}`}>
                  {status === "connected" ? <Wifi size={12} /> : <WifiOff size={12} />}
                  <span style={{ marginLeft: 4 }}>{moriOperatorUiText(STATUS_LABELS[status] ?? status)}</span>
                </span>
                {feishuChannel?.lastConnectedAt ? (
                  <small className="mori-muted">
                    {moriOperatorUiText("最近连接：")}{new Date(feishuChannel.lastConnectedAt).toLocaleString(i18n.language)}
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
                aria-label={moriOperatorUiText("启用飞书长连接")}
              />
            )}
          />

          <SettingsRow
            label="App ID"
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
            label="App Secret"
            control={(controlProps) => (
              <SettingsInput
                {...controlProps}
                type="password"
                autoComplete="off"
                value={appSecret}
                placeholder={hasSavedSecret ? moriOperatorUiText("已加密保存，留空保持不变") : moriOperatorUiText("请输入 App Secret")}
                onChange={(event) => {
                  resetChatList();
                  setAppSecret(event.target.value);
                  markDirty(true);
                  setNotice("");
                  setError("");
                }}
              />
            )}
          />

          <SettingsRow
            label={moriOperatorUiText("飞书站点")}
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.domain}
                onChange={(event) =>
                  updateForm("domain", event.target.value === "lark" ? "lark" : "feishu")
                }
              >
                <option value="feishu">{moriOperatorUiText("飞书（中国大陆）")}</option>
                <option value="lark">{moriOperatorUiText("Lark（国际）")}</option>
              </SettingsSelect>
            )}
          />

          {!isPersonal ? (
            <SettingsRow
              label={moriOperatorUiText("处理模式")}
              description={
                snapshot?.activePipelineReady
                  ? undefined
                  : moriOperatorUiText("自动回复功能尚未就绪，当前仅记录消息。")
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
                  <option value="observe_only">{moriOperatorUiText("仅观察模式（不发回复）")}</option>
                  <option value="active">{moriOperatorUiText("自动处理模式（消息直接交由助理处理）")}</option>
                </SettingsSelect>
              )}
            />
          ) : null}
        </SettingsGroup>
        <p className="mori-muted" style={{ margin: 0 }}>
          {moriOperatorUiText("图片权限提示：如需让助理查看飞书发来的图片（含引用回复图片），请在飞书开放平台开通")}{" "}
          <code>im:resource</code> {moriOperatorUiText("与")} <code>im:message</code> {moriOperatorUiText("权限并重新发布应用版本。")}
        </p>
        {isPersonal ? (
          <p className="mori-muted" style={{ margin: 0 }}>
            {moriOperatorUiText("隐私说明：个人飞书仅响应你本人发来的私聊消息，所有群聊与陌生人私聊都会自动忽略。开启连接后，请在「成员权限」中将你的飞书账号设为本人。")}
          </p>
        ) : null}
      </SettingsSection>

      {!isPersonal ? (
      <SettingsSection
        className="mori-settings-section"
        title={moriOperatorUiText("安全门禁")}
        description={moriOperatorUiText("非白名单群消息在入口直接拦截，不会发出任何回复。")}
      >
        <SettingsGroup>
          <SettingsRow
            label={moriOperatorUiText("群聊接入范围")}
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.groupScopeMode}
                onChange={(event) =>
                  updateForm("groupScopeMode", event.target.value as FeishuGroupScopeMode)
                }
              >
                <option value="allowlist">{moriOperatorUiText("仅白名单指定群")}</option>
                <option value="all">{moriOperatorUiText("所有已加入的群")}</option>
              </SettingsSelect>
            )}
          />

          <SettingsRow
            label={moriOperatorUiText("群聊要求 @机器人")}
            control={(controlProps) => (
              <Switch
                {...controlProps}
                checked={form.groupRequireMention}
                onCheckedChange={(checked) => updateForm("groupRequireMention", checked)}
                aria-label={moriOperatorUiText("群聊要求 @机器人")}
              />
            )}
          />

          <SettingsRow
            label={moriOperatorUiText("私聊接入范围")}
            control={(controlProps) => (
              <SettingsSelect
                {...controlProps}
                value={form.directMessageMode}
                onChange={(event) =>
                  updateForm("directMessageMode", event.target.value as FeishuDirectMessageMode)
                }
              >
                <option value="disabled">{moriOperatorUiText("禁止所有私聊")}</option>
                <option value="owner_only">{moriOperatorUiText("仅主人私聊")}</option>
                <option value="all">{moriOperatorUiText("允许所有私聊")}</option>
              </SettingsSelect>
            )}
          />
        </SettingsGroup>

        {form.groupScopeMode === "allowlist" ? (
          <div className="mori-feishu-allowlist">
            <div className="mori-feishu-allowlist-head">
              <div>
                <strong className="mori-feishu-allowlist-title">
                  {moriOperatorUiText("已选白名单群（")}{form.allowedChatIds.length}）
                </strong>
                <p className="mori-muted mori-feishu-allowlist-hint">
                  {moriOperatorUiText("只读拉取机器人已加入的群，勾选要测试的群后保存。")}
                </p>
              </div>
              <SettingsButton
                variant="secondary"
                type="button"
                disabled={!canQueryRemote || loadingChats}
                onClick={() => void handleLoadChats()}
              >
                {loadingChats ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
                <span>{loadingChats ? moriOperatorUiText("拉取中…") : moriOperatorUiText("加载群列表")}</span>
              </SettingsButton>
            </div>

            {chatsLoadedOnce && chats.length === 0 ? (
              <p className="mori-muted mori-feishu-allowlist-hint">
                {moriOperatorUiText("未查到群聊：请先把机器人拉入测试群，并授予 im:chat:readonly 权限。")}
              </p>
            ) : null}

            {chats.length > 0 ? (
              <ul className="mori-feishu-chat-list">
                {chats.map((chat) => {
                  const checked = form.allowedChatIds.includes(chat.chatId);
                  return (
                    <li key={chat.chatId}>
                      <label
                        className={[
                          "mori-check",
                          "mori-feishu-chat-row",
                          checked ? "is-checked" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAllowedChat(chat.chatId, chat.name)}
                          aria-label={moriOperatorUiText("白名单群 {{v0}}", {v0: chat.name || chat.chatId})}
                        />
                        <span className="mori-feishu-chat-name">{chat.name || moriOperatorUiText("未命名群")}</span>
                        <span
                          className={["mori-feishu-chat-tag", chat.isExternal ? "is-external" : ""]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          {chat.isExternal ? moriOperatorUiText("外部群") : moriOperatorUiText("内部群")}
                        </span>
                        {chat.memberCount !== undefined ? (
                          <span className="mori-feishu-chat-count">{chat.memberCount} {moriOperatorUiText("人")}</span>
                        ) : null}
                        <code className="mori-feishu-chat-id" title={chat.chatId}>
                          {chat.chatId}
                        </code>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {form.allowedChatIds.length > 0 ? (
              <div className="mori-feishu-chat-chips">
                {form.allowedChatIds.map((chatId) => {
                  const label =
                    chats.find((item) => item.chatId === chatId)?.name ||
                    form.allowedChatNames?.[chatId] ||
                    chatId;
                  return (
                    <span key={chatId} className="mori-feishu-chat-chip" title={chatId}>
                      <span className="mori-feishu-chat-chip-label">{label}</span>
                      <button
                        type="button"
                        onClick={() => toggleAllowedChat(chatId)}
                        aria-label={moriOperatorUiText("移除白名单群 {{v0}}", {v0: label})}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="mori-muted mori-feishu-allowlist-hint">
                {moriOperatorUiText("白名单为空时，所有群聊消息都会被拦截。")}
              </p>
            )}

            <div className="mori-feishu-chat-manual">
              <SettingsInput
                value={manualChatId}
                placeholder={moriOperatorUiText("手动输入 chat_id（如 oc_xxx）")}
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
                {moriOperatorUiText("添加")}
              </SettingsButton>
            </div>
          </div>
        ) : null}
      </SettingsSection>
      ) : null}

      {/* Saving lives in the shared settings save bar (保存设置); only the read-only probe stays here. */}
      <div className="mori-feishu-testbar">
        <SettingsButton
          variant="secondary"
          type="button"
          disabled={!canQueryRemote || testing}
          onClick={() => void handleTestConnection()}
        >
          {testing ? <LoaderCircle size={14} className="spinning" /> : <ShieldCheck size={14} />}
          <span>{testing ? moriOperatorUiText("正在测试…") : moriOperatorUiText("测试连接")}</span>
        </SettingsButton>
        {testResult?.ok ? (
          <span
            role="status"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#16a34a", fontSize: 13 }}
          >
            <CheckCircle2 size={15} />
            <span>
              {testResult.detail ?? moriOperatorUiText("连接成功")}
              {testResult.botName ? " " + moriOperatorUiText("· 机器人：{{v0}}", {v0: testResult.botName}) : ""}
              {testResult.botOpenId ? `（${testResult.botOpenId}）` : ""}
            </span>
          </span>
        ) : null}
      </div>

      {feishuChannel?.lastError ? (
        <p role="alert" className="mori-error">
          {moriOperatorUiText("连接失败原因：")}<UserFacingErrorText error={feishuChannel.lastError} />
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mori-error">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}
      {notice ? (
        <p role="status" style={{ color: "#16a34a", fontSize: 13, margin: 0 }}>
          {notice}
        </p>
      ) : null}
    </fieldset>
  );
});
