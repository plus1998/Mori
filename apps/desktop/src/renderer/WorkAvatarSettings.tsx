import { useEffect, useRef, useState } from "react";
import { WORK_AVATAR_PREFIX, WORK_AVATAR_SIZE, type AssistantPortrait, type WorkAvatarImage } from "../shared/mori-avatar";
import { COMPOSER_MAX_IMAGE_BYTES, isAllowedImageMediaType } from "./composer-attachments";
import { SettingsButton } from "./components/SettingsControls";
import { moriOperatorUiText } from "./mori-ui-copy";
import { WorkPortrait } from "./WorkPortrait";
import "./work-rooms.css";

async function makeThumbnail(file: File): Promise<WorkAvatarImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = WORK_AVATAR_SIZE;
    const context = canvas.getContext("2d");
    if (!context || !side) throw new Error("Invalid image");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
      0, 0, WORK_AVATAR_SIZE, WORK_AVATAR_SIZE);
    const result = canvas.toDataURL("image/png");
    if (!result.startsWith(WORK_AVATAR_PREFIX)) throw new Error("Invalid image");
    return result as WorkAvatarImage;
  } finally {
    bitmap.close();
  }
}

export function WorkAvatarSettings({
  name, value, disabled, onBusyChange, onChange,
}: {
  name: string;
  value: AssistantPortrait | null;
  disabled: boolean;
  onBusyChange(busy: boolean): void;
  onChange(value: WorkAvatarImage | null): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const action = value ? moriOperatorUiText("更换头像") : moriOperatorUiText("上传头像");
  useEffect(() => () => onBusyChange(false), [onBusyChange]);

  async function choose(target: HTMLInputElement) {
    const file = target.files?.[0];
    target.value = "";
    if (!file || disabled) return;
    if (!isAllowedImageMediaType(file.type) || file.size > COMPOSER_MAX_IMAGE_BYTES) {
      setError(moriOperatorUiText("请选择不超过 5 MB 的 PNG、JPG、WebP 或 GIF 图片。"));
      return;
    }
    onBusyChange(true);
    setError("");
    try {
      const next = await makeThumbnail(file);
      // The user may have switched assistants or closed the editor while the image was decoding.
      if (input.current === target) onChange(next);
    } catch {
      if (input.current === target) setError(moriOperatorUiText("无法读取头像，请换一张图片。"));
    } finally {
      if (input.current === target) onBusyChange(false);
    }
  }

  return (
    <div className="work-avatar-settings" role="group" aria-label={moriOperatorUiText("助理头像")}>
      <WorkPortrait size={48} name={name} avatar={value} />
      <input
        hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label={action} disabled={disabled}
        onChange={(e) => void choose(e.currentTarget)}
      />
      <SettingsButton type="button" variant="secondary" disabled={disabled} onClick={() => input.current?.click()}>
        {action}
      </SettingsButton>
      {value && (
        <SettingsButton type="button" variant="ghost" disabled={disabled}
          onClick={() => { setError(""); onChange(null); }}>
          {moriOperatorUiText("恢复默认头像")}
        </SettingsButton>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
