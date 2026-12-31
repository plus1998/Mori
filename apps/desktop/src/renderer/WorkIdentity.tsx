import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type CreateWorkAssistantInput, WORK_ASSISTANT_TEMPLATES } from "../shared/mori-assistants";
import type { AssistantPortrait } from "../shared/mori-avatar";
import { SettingsButton, SettingsInput, SettingsTextarea } from "./components/SettingsControls";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { MoriAvatar } from "./MoriAvatar";
import "./work-rooms.css";

export function NewWorkAssistant({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"avatar" | "identity">("avatar");
  const body = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<AssistantPortrait | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [role, setRole] = useState({ roleTitle: "", description: "", instructions: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    if (step === "identity") nameField.current?.focus();
  }, [step]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (submitting.current || busy || avatarBusy || !avatar) return;
    if (step === "avatar") {
      setStep("identity");
      setError("");
      return;
    }
    if (!name.trim() || !role.roleTitle.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (!window.eco) throw new Error("桌面连接尚未就绪。");
      const input: CreateWorkAssistantInput = { name: name.trim(), ...role, avatar };
      const created = await window.eco.moriAssistantsCreate(input);
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      submitting.current = false;
      setBusy(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="work-create"
      aria-labelledby="work-create-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <div className="work-create-title">
            <h2 id="work-create-title">{moriOperatorUiText("新建工作助理")}</h2>
            <small>{step === "avatar" ? moriOperatorUiText("第 1 步 · 选择形象") : moriOperatorUiText("第 2 步 · 填写信息")}</small>
          </div>
          <button aria-label={moriOperatorUiText("关闭")} type="button" disabled={busy} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div ref={body} className="work-create-body">
          {step === "avatar" ? (
            <MoriAvatarSettings value={avatar} onChange={setAvatar} disabled={busy || avatarBusy} onBusyChange={setAvatarBusy}/>
          ) : (
            <>
              <div className="work-create-selected-avatar">
                <MoriAvatar avatar={avatar} size={68}/>
                <div><strong>{moriOperatorUiText("已选形象")}</strong><small>{moriOperatorUiText("可以返回重新选择，填写的信息会保留。")}</small></div>
              </div>
              <div className="work-create-identity">
                <label>
                  {moriOperatorUiText("昵称")}
                  <SettingsInput
                    ref={nameField}
                    required
                    maxLength={60}
                    placeholder={moriOperatorUiText("例如 小舟")}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  {moriOperatorUiText("角色")}
                  <SettingsInput
                    required
                    maxLength={60}
                    placeholder={moriOperatorUiText("例如 客户成功经理")}
                    value={role.roleTitle}
                    onChange={(e) => setRole({ ...role, roleTitle: e.target.value })}
                  />
                </label>
              </div>
              <div className="work-create-presets">
                <span>{moriOperatorUiText("可选模板")}</span>
                {Object.entries(WORK_ASSISTANT_TEMPLATES)
                  .filter(([key]) => key !== "blank")
                  .map(([key, preset]) => (
                    <button
                      type="button"
                      key={key}
                      onClick={() => {
                        if (
                          (role.roleTitle || role.description || role.instructions) &&
                          !window.confirm("用模板替换当前角色、职责和工作指令？")
                        )
                          return;
                        setRole({ ...preset });
                      }}
                    >
                      {preset.roleTitle}
                    </button>
                  ))}
              </div>
              <label>
                {moriOperatorUiText("主要职责")}
                <SettingsTextarea
                  rows={2}
                  maxLength={500}
                  value={role.description}
                  placeholder={moriOperatorUiText("负责哪些事？什么情况下需要其他助理接手？")}
                  onChange={(e) => setRole({ ...role, description: e.target.value })}
                />
              </label>
              <label>
                {moriOperatorUiText("工作指令")}
                <SettingsTextarea
                  rows={5}
                  maxLength={20000}
                  value={role.instructions}
                  placeholder={moriOperatorUiText("例如，收到客户反馈时先确认影响范围，整理复现步骤，再请研发助理排查。未经确认，不承诺上线日期。")}
                  onChange={(e) => setRole({ ...role, instructions: e.target.value })}
                />
              </label>
              <small>{moriOperatorUiText("昵称和头像用于 Mori 内部展示。创建后可配置模型、飞书机器人和项目权限。")}</small>
            </>
          )}
          {error && <p role="alert"><UserFacingErrorText error={error} /></p>}
        </div>
        <footer>
          <SettingsButton type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {moriOperatorUiText("取消")}
          </SettingsButton>
          {step === "identity" ? <SettingsButton type="button" variant="secondary" disabled={busy || avatarBusy}
            onClick={()=>{setStep("avatar");setError("");}}>{moriOperatorUiText("上一步")}</SettingsButton> : null}
          <SettingsButton type="submit" variant="primary"
            disabled={busy || avatarBusy || !avatar || (step === "identity" && (!name.trim() || !role.roleTitle.trim()))}>
            {step === "avatar" ? moriOperatorUiText("下一步") : moriOperatorUiText(busy ? "创建中…" : "创建并配置")}
          </SettingsButton>
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
