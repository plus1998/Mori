import { moriOperatorUiText } from "./mori-ui-copy";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type CreateWorkAssistantInput, WORK_ASSISTANT_TEMPLATES } from "../shared/mori-assistants";
import type { MoriAvatarSettings as Portrait } from "../shared/mori-avatar";
import { SettingsButton, SettingsInput, SettingsTextarea } from "./components/SettingsControls";
import { MoriAvatarSettings } from "./MoriAvatarSettings";
import { WorkPortrait } from "./WorkPortrait";

export function NewWorkAssistant({ onClose, onCreated }: { onClose(): void; onCreated(id: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<Portrait | null>(null);
  const [role, setRole] = useState({ roleTitle: "", description: "", instructions: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || !name.trim() || !role.roleTitle.trim()) return;
    setBusy(true);
    setError("");
    try {
      if (!window.eco) throw new Error("桌面连接尚未就绪。");
      const input: CreateWorkAssistantInput = { name: name.trim(), ...role, avatar };
      const created = await window.eco.moriAssistantsCreate(input);
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
          <h2 id="work-create-title">{moriOperatorUiText("新建工作助理")}</h2>
          <button aria-label={moriOperatorUiText("关闭")} type="button" disabled={busy} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div className="work-create-body">
          <div className="work-create-identity">
            <WorkPortrait size={54} name={name} avatar={avatar} />
            <label>
              {moriOperatorUiText("昵称")}
              <SettingsInput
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
          <details>
            <summary>{moriOperatorUiText("更换头像")}</summary>
            <MoriAvatarSettings value={avatar} onChange={setAvatar} workName={name} />
          </details>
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
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <SettingsButton type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {moriOperatorUiText("取消")}
          </SettingsButton>
          <SettingsButton
            type="submit"
            variant="primary"
            disabled={busy || !name.trim() || !role.roleTitle.trim()}
          >
            {busy ? "创建中…" : "创建并配置"}
          </SettingsButton>
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
