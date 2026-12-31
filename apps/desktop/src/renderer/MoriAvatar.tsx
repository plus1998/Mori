import { formatUserFacingError } from "./user-facing-error";
import { moriOperatorUiText } from "./mori-ui-copy";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  isBuiltinMascotKey,
  isCustomAvatarImage,
  defaultBuiltinMascotForAssistant,
  moriAvatarCrop,
  type AssistantPortrait,
} from "../shared/mori-avatar";
import { MORI_PET_CELL_HEIGHT, MORI_PET_CELL_WIDTH } from "../shared/mori-pet";
import { MoriIcon, type MoriIconMood } from "./MoriIcon";
import { MoriMascot } from "./MoriMascot";
import { DEFAULT_MORI_PET } from "./mori-default-pet";
import { getMoriAvatarSnapshot, subscribeMoriAvatar } from "./mori-avatar-store";
import "./mori-avatar.css";

const atlases = new Map<string, Promise<{ image: HTMLImageElement; pixels: Uint8ClampedArray }>>();

/** Shared subscription keeps every navigation entry in sync, even while chat is closed. */
export function MoriAssistantAvatar({ size }: { size: number }) {
  const { t } = useTranslation();
  const { avatar, error } = useSyncExternalStore(subscribeMoriAvatar, getMoriAvatarSnapshot);
  if (error) return (
    <span className="mori-avatar" style={{ width: size, height: size }}
      role="img" aria-label={t("moriAvatar.settingsFailed", { message: formatUserFacingError(error, { translate: t }) })} title={error ? formatUserFacingError(error, { translate: t }) : undefined}>
      <MoriIcon size={size} />
    </span>
  );
  return <MoriAvatar avatar={avatar ?? defaultBuiltinMascotForAssistant("personal")} size={size} />;
}

function loadAtlas(key: string) {
  const cached = atlases.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const pet = key === "builtin:mori" ? DEFAULT_MORI_PET : await window.eco!.moriPetAsset(key);
    const image = new Image();
    image.src = pet.image;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error(moriOperatorUiText("无法读取头像素材。"));
    context.drawImage(image, 0, 0);
    return { image, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data };
  })();
  if (atlases.size >= 8) atlases.delete(atlases.keys().next().value!);
  atlases.set(key, pending);
  void pending.catch(() => { if (atlases.get(key) === pending) atlases.delete(key); });
  return pending;
}

export function MoriAvatar({
  avatar,
  size = 34,
  mood = "idle",
  animated = false,
  gazeTracking = false,
  fallback,
}: {
  fallback?: ReactNode;
  avatar?: AssistantPortrait | null | undefined;
  size?: number;
  mood?: MoriIconMood;
  animated?: boolean;
  gazeTracking?: boolean;
}) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ key: string; image?: string; error?: string }>();
  const [failedImage,setFailedImage]=useState<string>();
  const petSettings = avatar && typeof avatar === "object" ? avatar : null;
  const petKey = petSettings?.petKey;
  const animation = petSettings?.animation ?? "idle";
  const frame = petSettings?.frame ?? 0;
  const zoom = petSettings?.zoom ?? 1;
  const key = JSON.stringify([petKey, animation, frame, zoom]);
  useEffect(() => {
    if (!petKey) return;
    let active = true;
    void loadAtlas(petKey).then(({ image, pixels }) => {
      const crop = moriAvatarCrop(pixels, image.naturalWidth, { petKey, animation, frame, zoom });
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      const context = canvas.getContext("2d");
      if (!context) throw new Error(moriOperatorUiText("无法绘制头像。"));
      // Draw only this cell, including when the crop extends outside its edges.
      context.drawImage(image, crop.originX, crop.originY, MORI_PET_CELL_WIDTH, MORI_PET_CELL_HEIGHT,
        (crop.originX - crop.x) * 256 / crop.size, (crop.originY - crop.y) * 256 / crop.size,
        MORI_PET_CELL_WIDTH * 256 / crop.size, MORI_PET_CELL_HEIGHT * 256 / crop.size);
      if (active) setResult({ key, image: canvas.toDataURL("image/png") });
    }).catch((error: unknown) => {
      if (active) setResult({ key, error: error instanceof Error ? error.message : String(error) });
    });
    return () => { active = false; };
  }, [petKey, animation, frame, zoom, key]);
  if (isBuiltinMascotKey(avatar)) {
    return (
      <MoriMascot
        mascot={avatar}
        size={size}
        mood={mood}
        animated={animated}
        gazeTracking={gazeTracking}
      />
    );
  }
  if (isCustomAvatarImage(avatar)) {
    if (failedImage === avatar && fallback) return fallback;
    return <span className="mori-avatar" style={{width:size,height:size}} role="img" aria-label={t("moriUi.moriAssistant.assistantAvatar")}>
      {failedImage === avatar ? <MoriIcon size={size} mood={mood}/> :
        <img src={avatar} alt="" onError={()=>setFailedImage(avatar)}/>}
    </span>;
  }
  if (!avatar) {
    return gazeTracking ? (
      <MoriMascot mascot="builtin:bud" size={size} mood={mood} animated={animated} gazeTracking />
    ) : (
      <MoriIcon size={size} mood={mood} animated={animated} />
    );
  }
  const current = result?.key === key ? result : undefined;
  if (current?.error && fallback) return fallback;
  return (
    <span className="mori-avatar" style={{ width: size, height: size }}
      role="img" aria-label={current?.error ? t("moriAvatar.loadFailed", { message: formatUserFacingError(current.error, { translate: t }) }) : t("moriUi.moriAssistant.assistantAvatar")}
      title={current?.error ? formatUserFacingError(current?.error, { translate: t }) : undefined}>
      {current?.image ? <img src={current.image} alt="" /> : current?.error ? <MoriIcon size={size} mood={mood} animated={animated} /> : null}
    </span>
  );
}
