import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import {
  Activity,
  BookOpen,
  Check,
  ClipboardCheck,
  LoaderCircle,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import type { IMPlatform } from "../shared/im-channel";
import { SettingsButton } from "./components/SettingsControls";

interface PlatformOption {
  id: string;
  platform?: IMPlatform;
  name: string;
  subtitle: string;
  supported: boolean;
}

const PLATFORM_OPTIONS: PlatformOption[] = [
  {
    id: "feishu",
    platform: "feishu",
    name: "飞书（企业自建应用）",
    subtitle: "支持长连接收发群聊/私聊消息、交互审批卡片、成员通讯录同步与飞书云文档读写",
    supported: true,
  },
  {
    id: "wecom",
    name: "企业微信",
    subtitle: "后续支持企业内部应用接入与审批卡片协同",
    supported: false,
  },
  {
    id: "dingtalk",
    name: "钉钉",
    subtitle: "后续支持企业自建应用流式事件与群机器人交互",
    supported: false,
  },
  {
    id: "slack",
    name: "Slack",
    subtitle: "后续支持 Workspace Socket Mode 与 Thread 协作",
    supported: false,
  },
];

const FEATURE_HIGHLIGHTS = [
  {
    icon: Sparkles,
    title: "智能分诊与项目派发",
    description:
      "第一关结构化分诊自动识别项目与意图；你的高置信指令直接派发给工作 Agent，写代码任务默认 Git Worktree 隔离执行。",
  },
  {
    icon: ClipboardCheck,
    title: "身份隔离与需求卡审批",
    description:
      "按主人 / 协作者 / 同事 / 访客分级隔离；外部需求先澄清并生成需求卡交你审批，敏感操作同样推卡确认。",
  },
  {
    icon: BookOpen,
    title: "独立知识库、密码箱与浏览器",
    description:
      "每个工作伙伴拥有独立进程、独立工作密码箱、独立浏览器分区、独立四层记忆与本地/飞书知识库，与个人助理彻底隔离。",
  },
  {
    icon: Activity,
    title: "多工作伙伴同群协作防环",
    description:
      "可按研发、产品、运维等角色创建多个工作伙伴并拉入同一个飞书群协作，内置同伴识别与跳数熔断；审批绝不发往个人微信。",
  },
];

export function MoriOperatorOnboarding({
  assistantName,
  roleTitle,
  busy,
  error,
  onActivate,
}: {
  assistantName?: string | undefined;
  roleTitle?: string | undefined;
  busy: boolean;
  error: string;
  onActivate: (platforms: IMPlatform[]) => Promise<void>;
}) {
  const [selectedPlatforms, setSelectedPlatforms] = useState<IMPlatform[]>(["feishu"]);

  const togglePlatform = (platform: IMPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform) ? prev.filter((item) => item !== platform) : [...prev, platform],
    );
  };

  const canConfirm = !busy && selectedPlatforms.length > 0;

  return (
    <div
      className="mori-operator-onboarding"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        height: "100%",
        overflow: "auto",
        padding: "28px 20px 36px",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 740,
          display: "flex",
          flexDirection: "column",
          gap: 20,
        }}
      >
        {/* Hero / Intro */}
        <div
          style={{
            border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
            borderRadius: 14,
            padding: "22px 24px",
            background: "rgba(128, 128, 128, 0.04)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 34,
                height: 34,
                borderRadius: 10,
                background: "rgba(59, 130, 246, 0.14)",
                color: "var(--accent, #2563eb)",
              }}
            >
              <Radio size={18} />
            </span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
              {assistantName?.trim() ? moriOperatorUiText("工作伙伴「{{v0}}」", {v0: assistantName.trim()}) : moriOperatorUiText("Mori 工作伙伴")}
            </h2>
            {roleTitle?.trim() ? (
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(59, 130, 246, 0.14)",
                  color: "var(--accent, #2563eb)",
                }}
              >
                {roleTitle.trim()}
              </span>
            ) : null}
            <span
              style={{
                fontSize: 11,
                padding: "2px 8px",
                borderRadius: 999,
                background: "rgba(128, 128, 128, 0.14)",
                opacity: 0.85,
              }}
            >
              {moriOperatorUiText("独立工作助理 · 全链路隔离")}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.65, opacity: 0.86 }}>
            {moriOperatorUiText("为当前工作伙伴开通独立企业 IM 工作台：绑定专属飞书应用、配置角色职责与分诊路由、管理同群多工作伙伴协作防环与需求卡审批。\n            所有记忆、知识库、密码箱、浏览器登录态均与个人助理隔离，且工作审批绝不会推送到你的个人微信。")}
          </p>
        </div>

        {/* Capabilities Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: 12,
          }}
        >
          {FEATURE_HIGHLIGHTS.map(({ icon: Icon, title, description }) => (
            <div
              key={title}
              style={{
                border: "1px solid var(--border-subtle, rgba(128,128,128,0.2))",
                borderRadius: 12,
                padding: "14px 16px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Icon size={15} style={{ opacity: 0.85 }} />
                <strong style={{ fontSize: 13.5 }}>{moriOperatorUiText(title)}</strong>
              </div>
              <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, opacity: 0.78 }}>
                {moriOperatorUiText(description)}
              </p>
            </div>
          ))}
        </div>

        {/* Platform Selection */}
        <div
          style={{
            border: "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
            borderRadius: 14,
            padding: "18px 20px",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <strong style={{ fontSize: 14 }}>{moriOperatorUiText("选择要开通的 IM 平台")}</strong>
            <span style={{ fontSize: 12, opacity: 0.7 }}>{moriOperatorUiText("当前开放飞书企业应用，后续逐步支持更多平台")}</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {PLATFORM_OPTIONS.map((item) => {
              const checked = Boolean(item.platform && selectedPlatforms.includes(item.platform));
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.supported || busy}
                  onClick={() => {
                    if (item.platform) togglePlatform(item.platform);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    width: "100%",
                    textAlign: "left",
                    padding: "12px 14px",
                    borderRadius: 10,
                    cursor: item.supported ? "pointer" : "not-allowed",
                    opacity: item.supported ? 1 : 0.56,
                    color: "inherit",
                    background: checked ? "rgba(59, 130, 246, 0.1)" : "transparent",
                    border: checked
                      ? "1px solid rgba(59, 130, 246, 0.55)"
                      : "1px solid var(--border-subtle, rgba(128,128,128,0.22))",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                    <span
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 5,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        background: checked ? "var(--accent, #2563eb)" : "transparent",
                        color: checked ? "#fff" : "inherit",
                        border: checked
                          ? "1px solid var(--accent, #2563eb)"
                          : "1px solid var(--border-subtle, rgba(128,128,128,0.4))",
                      }}
                    >
                      {checked ? <Check size={12} /> : null}
                    </span>
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        {item.supported ? <Send size={13} /> : null}
                        <strong style={{ fontSize: 13.5 }}>{moriOperatorUiText(item.name)}</strong>
                      </div>
                      <span style={{ fontSize: 12, opacity: 0.76 }}>{moriOperatorUiText(item.subtitle)}</span>
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: 11,
                      padding: "2px 8px",
                      borderRadius: 999,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                      background: item.supported
                        ? "rgba(34, 197, 94, 0.14)"
                        : "rgba(128, 128, 128, 0.14)",
                      color: item.supported ? "#15803d" : "inherit",
                    }}
                  >
                    {item.supported ? moriOperatorUiText("已支持") : moriOperatorUiText("即将支持")}
                  </span>
                </button>
              );
            })}
          </div>

          {error ? (
            <p role="alert" className="mori-error" style={{ margin: 0 }}>
              <UserFacingErrorText error={error} />
            </p>
          ) : null}

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              paddingTop: 6,
              borderTop: "1px solid var(--border-subtle, rgba(128,128,128,0.16))",
            }}
          >
            <span style={{ fontSize: 12, opacity: 0.72, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={14} />
              <span>{moriOperatorUiText("开通后将进入 4 步快速引导，一站式完成模型、飞书应用、门禁与主人绑定；可随时停用。")}</span>
            </span>
            <SettingsButton
              type="button"
              variant="primary"
              disabled={!canConfirm}
              onClick={() => void onActivate(selectedPlatforms)}
            >
              {busy ? <LoaderCircle size={14} className="spinning" /> : <Radio size={14} />}
              <span>
                {busy
                  ? moriOperatorUiText("正在开通…")
                  : selectedPlatforms.includes("feishu")
                    ? moriOperatorUiText("开通并开始快速引导（飞书）")
                    : moriOperatorUiText("开通并开始快速引导")}
              </span>
            </SettingsButton>
          </div>
        </div>
      </div>
    </div>
  );
}
