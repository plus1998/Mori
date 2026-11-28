import type { ComponentPropsWithRef } from "react";

export function ComposerSurface({
  compact = false,
  iconOnly = false,
  voiceRecording = false,
  ...props
}: Omit<ComponentPropsWithRef<"div">, "className"> & {
  compact?: boolean;
  iconOnly?: boolean;
  voiceRecording?: boolean;
}) {
  const className = [
    "codex-composer",
    compact ? "is-compact" : "",
    iconOnly ? "is-icon-only" : "",
    voiceRecording ? "is-voice-recording" : "",
  ].filter(Boolean).join(" ");
  return <div {...props} className={className} />;
}
