import { UserFacingErrorText } from "./UserFacingErrorText";
import { Check, ImagePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MORI_PET_ANIMATIONS, type MoriPetAnimation, type MoriPetList } from "../shared/mori-pet";
import {
  FOREST_MASCOT_KEYS,
  OCEAN_MASCOT_KEYS,
  WORK_AVATAR_SIZE,
  isBuiltinMascotKey,
  isCustomAvatarImage,
  petAvatar,
  type AssistantPortrait,
  type BuiltinMascotKey,
  type MoriAvatarSettings as AvatarSettings,
  type WorkAvatarImage,
} from "../shared/mori-avatar";
import { COMPOSER_MAX_IMAGE_BYTES, isAllowedImageMediaType } from "./composer-attachments";
import { SettingsButton, SettingsSelect } from "./components/SettingsControls";
import { MoriAvatar } from "./MoriAvatar";
import { BUILTIN_MASCOTS, MoriMascot } from "./MoriMascot";
import { moriOperatorUiKey } from "../shared/mori-operator-ui-i18n";

function poses(t: (key: string) => string): Record<MoriPetAnimation, string> {
  return {
    idle: t("moriAvatar.idleRecommended"),
    waving: t("moriAvatar.wave"),
    "running-right": t("moriAvatar.moveRight"),
    "running-left": t("moriAvatar.moveLeft"),
    jumping: t("moriAvatar.jump"),
    failed: t("moriAvatar.failed"),
    waiting: t("moriAvatar.waitingForResponse"),
    running: t("moriAvatar.working"),
    review: t("moriAvatar.review"),
  };
}
const firstFrame = (petKey: string): AvatarSettings => ({ petKey, animation: "idle", frame: 0, zoom: 1 });
const categories = ["forest", "ocean", "custom"] as const;
type Category = (typeof categories)[number];
function categoryOf(value: AssistantPortrait | null): Category {
  return isBuiltinMascotKey(value) ? BUILTIN_MASCOTS[value].series : value ? "custom" : "forest";
}

/** Keep the original bounded, square PNG upload format and main-process validation. */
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
    if (!isCustomAvatarImage(result)) throw new Error("Invalid image");
    return result;
  } finally {
    bitmap.close();
  }
}

/** One source of truth for the visible assistant: a built-in mascot, a pet frame, or a local image.
 * Changing categories is only browsing. Only choosing a tile or successfully decoding a
 * custom file changes the parent's draft. Both creation and editing use this same picker.
 */
export function MoriAvatarSettings({
  value,
  onChange,
  defaultMascot = null,
  allowCustomImage = true,
  disabled = false,
  onBusyChange,
  petList,
  onRefreshPets,
}: {
  value: AssistantPortrait | null;
  onChange(value: AssistantPortrait | null): void;
  defaultMascot?: BuiltinMascotKey | null;
  allowCustomImage?: boolean;
  disabled?: boolean;
  onBusyChange?: ((busy: boolean) => void) | undefined;
  petList?: MoriPetList | undefined;
  onRefreshPets?: (() => Promise<void>) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const ui = (text: string) => t(moriOperatorUiKey(text), { defaultValue: text });
  const effective = value ?? defaultMascot;
  const selectedPet = petAvatar(value);
  const [category, setCategory] = useState<Category>(() => categoryOf(effective));
  const categoryId = useId();
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const busyRef = useRef(false);
  const [localList, setLocalList] = useState<MoriPetList>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const list = onRefreshPets ? petList : localList;
  const locked = disabled || busy;
  const imageSelected = isCustomAvatarImage(value);
  const chinese = i18n.resolvedLanguage?.startsWith("zh") ?? false;
  const mascotLabel = (key: BuiltinMascotKey) => chinese ? BUILTIN_MASCOTS[key].zhLabel : BUILTIN_MASCOTS[key].label;
  const categoryLabels = { forest: t("moriSidebar.forest"), ocean: t("moriSidebar.ocean"), custom: t("moriSidebar.pets") };
  const currentLabel = isBuiltinMascotKey(effective) ? mascotLabel(effective) : imageSelected ? ui("自定义图片")
    : selectedPet ? (list?.pets.find(pet => pet.key === selectedPet.petKey)?.name ?? ui("桌宠形象")) : "";
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; busyRef.current = false; onBusyChange?.(false); };
  }, [onBusyChange]);
  const refresh = useCallback(async () => {
    setError("");
    try {
      if (onRefreshPets) await onRefreshPets();
      else {
        const next = await window.eco!.moriPetsList();
        if (live.current) setLocalList(next);
      }
    } catch (err) {
      if (live.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, [onRefreshPets]);
  useEffect(() => { if (!onRefreshPets) void refresh(); }, [onRefreshPets, refresh]);

  function startBusy() {
    if (disabled || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    return true;
  }
  function endBusy() {
    busyRef.current = false;
    if (live.current) {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  const importPet = async () => {
    if (!startBusy()) return;
    try {
      const pet = await window.eco!.moriPetsImport();
      if (pet && live.current) {
        await refresh();
        if (live.current) onChange(firstFrame(pet.key));
      }
    } catch (err) {
      if (live.current) setError(err instanceof Error ? err.message : String(err));
    } finally { endBusy(); }
  };
  async function upload(target: HTMLInputElement) {
    const file = target.files?.[0];
    target.value = "";
    if (!file || !allowCustomImage || disabled || busyRef.current) return;
    if (!isAllowedImageMediaType(file.type) || file.size > COMPOSER_MAX_IMAGE_BYTES) {
      setError(ui("请选择不超过 5 MB 的 PNG、JPG、WebP 或 GIF 图片。"));
      return;
    }
    if (!startBusy()) return;
    try {
      const image = await makeThumbnail(file);
      if (live.current && input.current === target) onChange(image);
    } catch {
      if (live.current && input.current === target) setError(ui("无法读取头像，请换一张图片。"));
    } finally { endBusy(); }
  }
  function select(value: AssistantPortrait) {
    if (locked) return;
    setError("");
    onChange(value);
  }

  return (
    <div className="mori-avatar-settings">
      <div className="mori-avatar-selection-summary" aria-live="polite">
        {effective ? <>
          <MoriAvatar avatar={effective} size={46}/>
          <div><small>{ui("已选形象")}</small><strong>{currentLabel}</strong></div>
        </> : <span>{ui(allowCustomImage ? "先选一个喜欢的形象，也可以上传自定义图片。" : "先选一个喜欢的形象。")}</span>}
      </div>
      <div className="mori-avatar-categories" role="tablist" aria-label={ui("形象系列")}>
        {categories.map((group) => (
          <button
            key={group}
            type="button"
            role="tab"
            id={`${categoryId}-${group}`}
            aria-selected={category === group}
            aria-controls={`${categoryId}-panel`}
            tabIndex={category === group ? 0 : -1}
            disabled={locked}
            onClick={() => { setCategory(group); setError(""); }}
            onKeyDown={event=>{
              const at=categories.indexOf(group);
              const next=event.key==="ArrowRight" ? categories[(at+1)%categories.length] :
                event.key==="ArrowLeft" ? categories[(at+categories.length-1)%categories.length] :
                event.key==="Home" ? categories[0] : event.key==="End" ? categories[categories.length-1] : undefined;
              if(!next||locked)return;
              event.preventDefault();
              setCategory(next);setError("");
              document.getElementById(`${categoryId}-${next}`)?.focus();
            }}
          >{categoryLabels[group]}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${categoryId}-panel`} aria-labelledby={`${categoryId}-${category}`}>
        {category !== "custom" ? (
          <div className="mori-avatar-options" role="group" aria-label={t(category === "forest" ? "moriSidebar.forestAvatars" : "moriSidebar.oceanAvatars")}>
            {(category === "forest" ? FOREST_MASCOT_KEYS : OCEAN_MASCOT_KEYS).map(key => {
              const selected = effective === key;
              return (
                <button type="button" key={key} disabled={locked} aria-pressed={selected} aria-label={mascotLabel(key)}
                  title={mascotLabel(key)} onClick={() => select(key)}>
                  {selected ? <Check className="mori-avatar-option-check" size={15} aria-hidden="true"/> : null}
                  <MoriMascot mascot={key} size={68} gazeTracking/>
                  <span>{mascotLabel(key)}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mori-avatar-custom">
            <p className="mori-settings-hint">{ui(allowCustomImage ? "上传图片或选择已导入的桌宠，都会替换当前形象。" : "选择已导入的桌宠作为助理形象。")}</p>
            <div className="mori-avatar-options" role="group" aria-label={t("moriSidebar.avatars")}>
              {allowCustomImage ? <>
                <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif"
                  aria-label={ui("上传自定义图片")} disabled={locked} onChange={e => void upload(e.currentTarget)}/>
                <button type="button" className="mori-avatar-upload-option" disabled={locked}
                  aria-pressed={imageSelected} aria-label={ui(imageSelected ? "更换自定义图片" : "上传自定义图片")} onClick={() => input.current?.click()}>
                  {imageSelected ? <Check className="mori-avatar-option-check" size={15} aria-hidden="true"/> : null}
                  {imageSelected ? <MoriAvatar avatar={value} size={68}/> : <span className="mori-avatar-upload-icon"><ImagePlus size={28} aria-hidden="true"/></span>}
                  <span>{ui(imageSelected ? "更换自定义图片" : "上传自定义图片")}</span>
                </button>
              </> : null}
              {list?.pets.map(pet => {
                const selected = selectedPet?.petKey === pet.key;
                return <button type="button" key={pet.key} disabled={locked} aria-pressed={selected} aria-label={pet.name} onClick={() => select(firstFrame(pet.key))}>
                  {selected ? <Check className="mori-avatar-option-check" size={15} aria-hidden="true"/> : null}
                  <MoriAvatar avatar={selected ? selectedPet : firstFrame(pet.key)} size={68}/>
                  <span>{pet.name}</span>
                </button>;
              })}
            </div>
            <div className="mori-pet-actions">
              <SettingsButton variant="secondary" type="button" disabled={locked} onClick={() => void importPet()}>
                {t("moriAvatar.importPet")}
              </SettingsButton>
              <SettingsButton variant="secondary" type="button" disabled={locked} onClick={() => void refresh()}>
                {t("moriAvatar.refreshList")}
              </SettingsButton>
            </div>
            {selectedPet ? (
              <div className="mori-avatar-editor">
                <div className="mori-avatar-previews" aria-label={t("moriAvatar.avatarPreview")}>
                  <MoriAvatar avatar={selectedPet} size={60} />
                  <MoriAvatar avatar={selectedPet} size={34} />
                </div>
                <label>
                  {t("moriAvatar.animation")}
                  <SettingsSelect disabled={locked} value={selectedPet.animation} onChange={event => select({ ...selectedPet, animation: event.target.value as MoriPetAnimation, frame: 0 })}>
                    {Object.entries(poses(t)).map(([pose, label]) => <option key={pose} value={pose}>{label}</option>)}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriAvatar.frame")}
                  <SettingsSelect disabled={locked} value={selectedPet.frame} onChange={event => select({ ...selectedPet, frame: Number(event.target.value) })}>
                    {MORI_PET_ANIMATIONS[selectedPet.animation].durations.map((_, frame) => <option key={frame} value={frame}>{t("moriAvatar.frameNumber", { frame: frame + 1 })}</option>)}
                  </SettingsSelect>
                </label>
                <label>
                  {t("moriAvatar.faceZoom", { zoom: selectedPet.zoom.toFixed(1) })}
                  <input type="range" min={1} max={2.5} step={0.1} value={selectedPet.zoom} disabled={locked}
                    onChange={event => select({ ...selectedPet, zoom: Number(event.target.value) })}/>
                </label>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {selectedPet && list && selectedPet.petKey !== "builtin:mori" && !list.pets.some(pet => pet.key === selectedPet.petKey) ?
        <p className="mori-error" role="alert">{t("moriAvatar.unavailable")}</p> : null}
      {error || list?.errors.length ? <p className="mori-error" role="alert"><UserFacingErrorText error={[error, ...(list?.errors ?? [])].filter(Boolean).join("；")} /></p> : null}
    </div>
  );
}
