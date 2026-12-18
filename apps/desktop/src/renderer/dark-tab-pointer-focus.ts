import type { HTMLAttributes } from "react";

/** Chromium can keep :focus-visible after clicking the already-focused tab.
 * Only suppress its paint, not the actual focus, until the next keyboard input.
 */
export const darkTabPointerFocus = {
  onPointerDown(event) {
    if (!event.isPrimary || event.button !== 0) return;
    const button = event.currentTarget;
    const document = button.ownerDocument;
    if (document.documentElement.dataset.theme === "dark" &&
        document.activeElement === button && button.matches(":focus-visible")) {
      button.dataset.tabPointerFocus = "";
    }
  },
  onKeyDown(event) {
    delete event.currentTarget.dataset.tabPointerFocus;
  },
  onBlur(event) {
    delete event.currentTarget.dataset.tabPointerFocus;
  },
} satisfies Pick<HTMLAttributes<HTMLButtonElement>, "onPointerDown" | "onKeyDown" | "onBlur">;
