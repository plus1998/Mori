import { useState } from "react";
import { WORK_AVATAR_PREFIX, type AssistantPortrait } from "../shared/mori-avatar";
import { MoriAvatar } from "./MoriAvatar";

export function WorkPortrait({
  name,
  avatar,
  size = 32,
}: {
  name: string;
  avatar?: AssistantPortrait | null | undefined;
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  if (typeof avatar === "string" && avatar.startsWith(WORK_AVATAR_PREFIX) && avatar !== failed) {
    return (
      <img className="work-portrait" src={avatar} alt="" width={size} height={size}
        onError={() => setFailed(avatar)} />
    );
  }
  const hue = Array.from(name).reduce((seed, ch) => (seed * 31 + ch.codePointAt(0)!) % 360, 200);
  const fallback = (
    <span
      className="work-portrait"
      aria-hidden
      style={{
        width: size,
        height: size,
        background: `hsl(${hue} 42% 40%)`,
        fontSize: Math.round(size * 0.43),
      }}
    >
      {Array.from(name.trim())[0]?.toUpperCase() || "助"}
    </span>
  );
  // Keep existing pet portraits visible without offering pets for new uploads.
  return avatar && typeof avatar !== "string"
    ? <MoriAvatar avatar={avatar} size={size} fallback={fallback} />
    : fallback;
}
