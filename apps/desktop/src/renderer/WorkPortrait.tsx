import type { MoriAvatarSettings as Portrait } from "../shared/mori-avatar";
import { MoriAvatar } from "./MoriAvatar";
export function WorkPortrait({
  name,
  avatar,
  size = 32,
}: {
  name: string;
  avatar?: Portrait | null | undefined;
  size?: number;
}) {
  if (avatar) return <MoriAvatar avatar={avatar} size={size} />;
  const hue = Array.from(name).reduce((seed, ch) => (seed * 31 + ch.codePointAt(0)!) % 360, 200);
  return (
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
}
