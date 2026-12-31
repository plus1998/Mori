import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import { AlertTriangle, CircleHelp, Crown, Info, LoaderCircle, RefreshCw, Users } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { IMPlatform } from "../shared/im-channel";
import {
  OWNER_PRINCIPAL_ID,
  PRINCIPAL_ROLES,
  type OperatorSnapshot,
  type PrincipalRecord,
  type PrincipalRole,
} from "../shared/im-operator";
import { defaultFeishuChannelIdForAssistant } from "../shared/mori-assistants";
import { AppMessage, useAppMessage } from "./AppMessage";
import { SettingsButton, SettingsInput, SettingsSelect } from "./components/SettingsControls";
import { ICON_STROKE } from "./icon-metrics";

type MemberFilter = "all" | "owner" | "external" | "internal" | "guest";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const PLATFORM_LABELS: Record<IMPlatform, string> = {
  feishu: "飞书",
  wechat: "微信",
};

const PLATFORM_ICONS: Partial<Record<IMPlatform, string>> = {
  feishu: "./platform-icons/feishu.png",
};

const ROLE_SHORT_LABELS: Record<PrincipalRole, string> = {
  owner: "主人",
  trusted: "信任协作者",
  colleague: "内部同事",
  guest: "外部/陌生人",
};

const NAME_MISSING_LABELS: Record<string, string> = {
  missing_user_base_scope: "缺少飞书 contact:user.base:readonly 权限，姓名无法获取",
  external_dm_no_shared_chat: "外部用户纯私聊且无共同群，暂无法读取姓名",
};

function principalDisplayName(principal: PrincipalRecord | undefined, fallback: string): string {
  if (!principal) return fallback;
  const named =
    principal.identities.find((item) => item.platform === "feishu" && item.rawName?.trim()) ??
    principal.identities.find((item) => item.rawName?.trim());
  return named?.rawName || principal.displayName || fallback;
}

function RoleTag({ role }: { role: PrincipalRole }) {
  return <span className="mori-op-role-tag">{moriOperatorUiText(ROLE_SHORT_LABELS[role])}</span>;
}

const ID_POPUP_MAX_WIDTH = 300;
const POPUP_VIEWPORT_MARGIN = 8;
const POPUP_CLOSE_DELAY_MS = 160;

interface OperatorIdField {
  label: string;
  value: string;
}
interface OperatorIdGroup {
  id: string;
  heading: string;
  fields: OperatorIdField[];
}

function OperatorHintPopup({
  label,
  icon: Icon = Info,
  children,
}: {
  label: string;
  icon?: typeof Info;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const anchorRef = useRef<DOMRect | null>(null);
  const placedRef = useRef(false);
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeNow = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);

  const scheduleClose = useCallback(
    (buttons?: number) => {
      if (buttons !== undefined && buttons !== 0) return;
      cancelClose();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setOpen(false);
      }, POPUP_CLOSE_DELAY_MS);
    },
    [cancelClose],
  );

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(ID_POPUP_MAX_WIDTH, window.innerWidth - POPUP_VIEWPORT_MARGIN * 2);
    anchorRef.current = rect;
    placedRef.current = false;
    setPos({
      top: rect.bottom + 6,
      left: Math.max(
        POPUP_VIEWPORT_MARGIN,
        Math.min(rect.left, window.innerWidth - width - POPUP_VIEWPORT_MARGIN),
      ),
    });
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  useLayoutEffect(() => {
    if (!open || placedRef.current) return;
    const popup = popupRef.current;
    const anchor = anchorRef.current;
    if (!popup || !anchor) return;
    placedRef.current = true;
    const height = popup.offsetHeight;
    const fitsBelow = anchor.bottom + 6 + height <= window.innerHeight - POPUP_VIEWPORT_MARGIN;
    if (fitsBelow) return;
    const above = anchor.top - 6 - height;
    setPos((current) => ({
      ...current,
      top:
        above >= POPUP_VIEWPORT_MARGIN
          ? above
          : Math.max(POPUP_VIEWPORT_MARGIN, window.innerHeight - POPUP_VIEWPORT_MARGIN - height),
    }));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNow();
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".mori-op-idinfo-popup")) return;
      closeNow();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [open, closeNow]);

  useEffect(() => cancelClose, [cancelClose]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="mori-op-idinfo"
        aria-label={label}
        aria-describedby={open ? popupId : undefined}
        onPointerEnter={show}
        onPointerLeave={(event) => scheduleClose(event.buttons)}
        onFocus={show}
        onBlur={(event) => {
          if (popupRef.current?.contains(event.relatedTarget as Node | null)) return;
          scheduleClose();
        }}
        onClick={() => (open ? closeNow() : show())}
      >
        <Icon size={13} strokeWidth={ICON_STROKE} />
      </button>
      {open
        ? createPortal(
            <div
              ref={popupRef}
              id={popupId}
              role="dialog"
              aria-label={label}
              className="mori-op-idinfo-popup"
              style={{ top: pos.top, left: pos.left }}
              onPointerEnter={cancelClose}
              onPointerLeave={(event) => scheduleClose(event.buttons)}
            >
              {children}
            </div>,
            triggerRef.current?.closest("dialog[open]") ?? document.body,
          )
        : null}
    </>
  );
}

export function MoriOperatorMembersTab({
  assistantId,
  snapshot,
  onReload,
  onModalStateChange,
}: {
  assistantId?: string | undefined;
  snapshot: OperatorSnapshot;
  onReload: () => Promise<void>;
  onModalStateChange?: ((state: { dirty: boolean; saving: boolean }) => void) | undefined;
}) {
  const defaultChannelId = assistantId ? defaultFeishuChannelIdForAssistant(assistantId) : "feishu:default";
  const [memberFilter, setMemberFilter] = useState<MemberFilter>("all");
  const [syncingMembers, setSyncingMembers] = useState(false);
  const [syncWarnings, setSyncWarnings] = useState<string[]>([]);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [editingNoteById, setEditingNoteById] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const { state: appMessage, dismiss: dismissAppMessage, showSuccess } = useAppMessage();

  const modalDirty = Object.entries(editingNoteById).some(([id, note]) =>
    note !== (snapshot.members.find((member) => member.id === id)?.note ?? ""));
  const modalSaving = syncingMembers || !!memberBusyId;
  useEffect(() => {
    onModalStateChange?.({ dirty: modalDirty, saving: modalSaving });
  }, [modalDirty, modalSaving, onModalStateChange]);
  useEffect(() => {
    setSyncWarnings([]);
    setEditingNoteById({});
    setError("");
  }, [assistantId]);

  const filteredMembers = useMemo(() => {
    const list = snapshot.members ?? [];
    return list.filter((member) => {
      if (memberFilter === "all") return true;
      if (memberFilter === "owner") return member.role === "owner";
      if (memberFilter === "guest") return member.role === "guest";
      const hasExternal = member.identities.some((id) => id.isExternalTenant);
      if (memberFilter === "external") return hasExternal;
      if (memberFilter === "internal") return !hasExternal && member.identities.length > 0;
      return true;
    });
  }, [snapshot.members, memberFilter]);

  const handleSyncMembers = async () => {
    setSyncingMembers(true);
    setError("");
    dismissAppMessage();
    try {
      const res = await desktopApi().moriOperatorSyncMembers(defaultChannelId, assistantId);
      setSyncWarnings(res.warnings);
      showSuccess(moriOperatorUiText("已同步 {{v0}} 条飞书成员身份记录。", {v0: res.syncedCount}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingMembers(false);
    }
  };

  const handleUpdateMember = async (
    id: string,
    patch: { role?: PrincipalRole; note?: string; allowedProjects?: string[] },
  ) => {
    setMemberBusyId(id);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorUpdatePrincipal({ id, ...patch }, assistantId);
      showSuccess(moriOperatorUiText("成员权限与备注已更新。"));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleBindOwner = async (channelId: string, platformUserId: string) => {
    setMemberBusyId(platformUserId);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorBindOwnerIdentity({ channelId, platformUserId }, assistantId);
      showSuccess(moriOperatorUiText("已将该飞书身份绑定为主人（owner）账号。"));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleUnbindOwner = async (
    channelId: string,
    platformUserId: string,
    targetRole?: Exclude<PrincipalRole, "owner">,
    displayLabel?: string,
  ) => {
    setMemberBusyId(platformUserId);
    setError("");
    dismissAppMessage();
    try {
      await desktopApi().moriOperatorUnbindOwnerIdentity(
        {
          channelId,
          platformUserId,
          ...(targetRole ? { targetRole } : {}),
        },
        assistantId,
      );
      showSuccess(moriOperatorUiText("已取消「{{v0}}」的主人身份，已恢复为普通成员。", {v0: displayLabel?.trim() || platformUserId}));
      await onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemberBusyId(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {error ? (
        <p role="alert" className="mori-error" style={{ margin: 0 }}>
          <UserFacingErrorText error={error} />
        </p>
      ) : null}
      {appMessage ? (
        <AppMessage kind={appMessage.kind} message={appMessage.message} onDismiss={dismissAppMessage} />
      ) : null}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 13 }}>{moriOperatorUiText("成员（")}{filteredMembers.length}）</strong>
          <SettingsSelect
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value as MemberFilter)}
          >
            <option value="all">{moriOperatorUiText("全部成员")}</option>
            <option value="owner">{moriOperatorUiText("主人")}</option>
            <option value="external">{moriOperatorUiText("外部成员")}</option>
            <option value="internal">{moriOperatorUiText("内部成员")}</option>
            <option value="guest">{moriOperatorUiText("陌生人")}</option>
          </SettingsSelect>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <SettingsButton
            variant="primary"
            type="button"
            disabled={syncingMembers}
            onClick={() => void handleSyncMembers()}
          >
            {syncingMembers ? <LoaderCircle size={14} className="spinning" /> : <RefreshCw size={14} />}
            <span>{syncingMembers ? moriOperatorUiText("同步中…") : moriOperatorUiText("同步飞书成员")}</span>
          </SettingsButton>
          <OperatorHintPopup label={moriOperatorUiText("同步飞书成员说明")} icon={CircleHelp}>
            <p className="mori-op-idinfo-prose">
              {moriOperatorUiText("从飞书拉取群聊与通讯录，补齐成员姓名、所属租户与共同群关系。只读操作，不会向任何会话发送消息。")}
            </p>
          </OperatorHintPopup>
        </div>
      </div>

      {syncWarnings.length > 0 ? (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(245, 158, 11, 0.14)",
            color: "#b45309",
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
            <AlertTriangle size={15} />
            <span>{moriOperatorUiText("成员同步提示（权限缺口显式告知）：")}</span>
          </div>
          {syncWarnings.map((warning, idx) => (
            <div key={idx}>• {warning}</div>
          ))}
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {filteredMembers.map((member) => {
          const isOwner = member.id === OWNER_PRINCIPAL_ID;
          const singleOwnerIdentity =
            isOwner && member.identities.length === 1 ? member.identities[0] : undefined;
          const hasMultipleOwnerIdentities = isOwner && member.identities.length > 1;
          const noteValue = editingNoteById[member.id] ?? member.note;
          const firstFeishuIdentity = member.identities.find((id) => id.platform === "feishu");
          const primaryIdentity = firstFeishuIdentity ?? member.identities[0];
          const memberTitle = hasMultipleOwnerIdentities
            ? [...new Set(member.identities.map(identity => identity.rawName.trim() || identity.platformUserId))].join("、")
            : isOwner && primaryIdentity
              ? primaryIdentity.rawName.trim() || primaryIdentity.platformUserId
              : isOwner && member.displayName === "主人" ? moriOperatorUiText("主人") : principalDisplayName(member, primaryIdentity?.platformUserId || member.id);
          const memberIdGroups: OperatorIdGroup[] = [
            { id: member.id, heading: "成员", fields: [{ label: "成员 ID", value: member.id }] },
            ...member.identities.map((ident) => ({
              id: `${ident.channelId}:${ident.platformUserId}`,
              heading:
                member.identities.length > 1 && ident.platform === "feishu"
                  ? "飞书账号"
                  : (PLATFORM_LABELS[ident.platform] ?? ident.platform),
              fields: [
                { label: "用户 ID", value: ident.platformUserId },
                ...(ident.isExternalTenant
                  ? [{ label: "租户", value: "外部" }]
                  : ident.tenantKey
                    ? [{ label: "租户", value: "内部" }]
                    : []),
                ...(ident.tenantKey ? [{ label: "租户 ID", value: ident.tenantKey }] : []),
              ],
            })),
          ];
          return (
            <div
              key={member.id}
              style={{
                padding: 12,
                borderRadius: 10,
                border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "1 1 0", minWidth: 0 }}>
                  {isOwner ? <Crown size={15} color="#eab308" style={{ flex: "none" }} /> : null}
                  <strong
                    style={{
                      fontSize: 13,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={memberTitle}
                  >
                    {memberTitle}
                  </strong>
                  <RoleTag role={member.role} />
                  {member.identities.some((i) => i.isExternalTenant) ? (
                    <span
                      style={{
                        flex: "none",
                        fontSize: 11,
                        padding: "1px 6px",
                        borderRadius: 999,
                        background: "rgba(245, 158, 11, 0.16)",
                        color: "#d97706",
                      }}
                    >
                      {moriOperatorUiText("外部")}
                    </span>
                  ) : null}
                  <OperatorHintPopup label={moriOperatorUiText("查看成员标识符")}>
                    {memberIdGroups.map((group) => (
                      <div key={group.id} className="mori-op-idinfo-group">
                        <div className="mori-op-idinfo-heading">{group.heading}</div>
                        {group.fields.map((field) => (
                          <div key={field.label} className="mori-op-idinfo-field">
                            <div className="mori-op-idinfo-label">{moriOperatorUiText(field.label)}</div>
                            <div className="mori-op-idinfo-value">{field.value}</div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </OperatorHintPopup>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" }}>
                  <SettingsSelect
                    value={member.role}
                    disabled={
                      (isOwner && !singleOwnerIdentity) ||
                      memberBusyId === member.id ||
                      (singleOwnerIdentity
                        ? memberBusyId === singleOwnerIdentity.platformUserId
                        : false)
                    }
                    title={
                      hasMultipleOwnerIdentities
                        ? moriOperatorUiText("当前主人绑定了多个平台账号，请在下方逐个取消主人")
                        : undefined
                    }
                    onChange={(e) => {
                      const nextRole = e.target.value as PrincipalRole;
                      if (isOwner && singleOwnerIdentity && nextRole !== "owner") {
                        void handleUnbindOwner(
                          singleOwnerIdentity.channelId,
                          singleOwnerIdentity.platformUserId,
                          nextRole,
                          singleOwnerIdentity.rawName,
                        );
                        return;
                      }
                      void handleUpdateMember(member.id, { role: nextRole });
                    }}
                  >
                    {PRINCIPAL_ROLES.map((role) => (
                      <option key={role} value={role} disabled={role === "owner" && !isOwner}>
                        {moriOperatorUiText(ROLE_SHORT_LABELS[role])}
                      </option>
                    ))}
                  </SettingsSelect>

                  {singleOwnerIdentity ? (
                    <SettingsButton
                      variant="ghost"
                      type="button"
                      disabled={memberBusyId === singleOwnerIdentity.platformUserId}
                      onClick={() =>
                        void handleUnbindOwner(
                          singleOwnerIdentity.channelId,
                          singleOwnerIdentity.platformUserId,
                          undefined,
                          singleOwnerIdentity.rawName,
                        )
                      }
                    >
                      <span>{moriOperatorUiText("取消主人")}</span>
                    </SettingsButton>
                  ) : null}

                  {!isOwner && firstFeishuIdentity ? (
                    <SettingsButton
                      variant="secondary"
                      type="button"
                      disabled={memberBusyId === firstFeishuIdentity.platformUserId}
                      onClick={() =>
                        void handleBindOwner(
                          firstFeishuIdentity.channelId,
                          firstFeishuIdentity.platformUserId,
                        )
                      }
                    >
                      <Crown size={13} />
                      <span>{moriOperatorUiText("设为主人账号")}</span>
                    </SettingsButton>
                  ) : null}
                </div>
              </div>

              {member.identities.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  {member.identities.map((ident) => (
                    <div
                      key={`${ident.channelId}:${ident.platformUserId}`}
                      className="mori-muted"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span className="mori-op-identity-facts">
                        {PLATFORM_ICONS[ident.platform] ? (
                          <img
                            className="mori-op-platform-icon"
                            src={PLATFORM_ICONS[ident.platform]}
                            alt={moriOperatorUiText(PLATFORM_LABELS[ident.platform] ?? ident.platform)}
                            width={14}
                            height={14}
                          />
                        ) : (
                          <span>{moriOperatorUiText(PLATFORM_LABELS[ident.platform] ?? ident.platform)}</span>
                        )}
                        {ident.sourceChatIds.length > 0 ? (
                          <span
                            className="mori-op-shared-chats"
                            title={moriOperatorUiText("共同群 {{v0}} 个", {v0: ident.sourceChatIds.length})}
                          >
                            <Users size={12} strokeWidth={ICON_STROKE} />
                            <span className="mori-op-mono">{ident.sourceChatIds.length}</span>
                          </span>
                        ) : null}
                        {ident.rawName &&
                        (hasMultipleOwnerIdentities || ident.rawName !== primaryIdentity?.rawName) ? (
                          <span>{ident.rawName}</span>
                        ) : null}
                        {ident.nameMissingReason ? (
                          <span className="mori-op-identity-warning">
                            ⚠ {moriOperatorUiText(NAME_MISSING_LABELS[ident.nameMissingReason] ?? ident.nameMissingReason)}
                          </span>
                        ) : null}
                      </span>
                      {hasMultipleOwnerIdentities ? (
                        <SettingsButton
                          variant="ghost"
                          type="button"
                          disabled={memberBusyId === ident.platformUserId}
                          onClick={() =>
                            void handleUnbindOwner(
                              ident.channelId,
                              ident.platformUserId,
                              undefined,
                              ident.rawName,
                            )
                          }
                        >
                          <span>{moriOperatorUiText("取消主人")}</span>
                        </SettingsButton>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <small className="mori-muted">
                  {moriOperatorUiText("尚未绑定飞书账号，可在下方成员列表点击「设为主人账号」绑定")}
                </small>
              )}

              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <SettingsInput
                  value={noteValue}
                  placeholder={moriOperatorUiText("备注（例如：支付系统后端负责人 / 客户方 PM）")}
                  onChange={(e) =>
                    setEditingNoteById((prev) => ({ ...prev, [member.id]: e.target.value }))
                  }
                />
                <SettingsButton
                  variant="secondary"
                  type="button"
                  disabled={memberBusyId === member.id || noteValue === member.note}
                  onClick={() => void handleUpdateMember(member.id, { note: noteValue })}
                >
                  {moriOperatorUiText("保存备注")}
                </SettingsButton>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
