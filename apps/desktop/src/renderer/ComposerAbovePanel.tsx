import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { composerFloatingStyleForAnchor } from "./composer-floating";

/** A shared surface for the composer menu and its configuration / scheduling views. */
export function ComposerAbovePanel({
  anchorRef,
  triggerRef,
  className = "",
  label,
  id,
  role = "dialog",
  onClose,
  autoFocus = true,
  width,
  align = "start",
  fixedHeight,
  fitWindow = false,
  minHeight = 80,
  gap = 10,
  children,
  zIndex,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null> | undefined;
  className?: string;
  label: string;
  id?: string;
  role?: "dialog" | "menu" | "listbox";
  autoFocus?: boolean;
  width?: number;
  align?: "start" | "end";
  zIndex?: number | undefined;
  fixedHeight?: number;
  fitWindow?: boolean;
  minHeight?: number;
  gap?: number;
  onClose(): void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const update = () =>
      setStyle(
        composerFloatingStyleForAnchor(anchor, {
          width: width ?? anchor.getBoundingClientRect().width,
          align,
          prefer: "above",
          minHeight,
          fitWindow,
          ...(fixedHeight !== undefined ? { fixedHeight } : {}),
          gap,
        }),
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorRef, width, align, fixedHeight, fitWindow, minHeight, gap]);
  useEffect(() => {
    if (!autoFocus) return;
    const panel = panelRef.current;
    const frame = requestAnimationFrame(() => {
      const preferred = panel?.querySelector<HTMLElement>("[data-panel-autofocus]");
      if (preferred) preferred.focus();
      else if (!panel?.contains(document.activeElement))
        panel?.querySelector<HTMLElement>("button:not(:disabled), textarea, input, select")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (panel?.contains(document.activeElement)) triggerRef?.current?.focus();
    };
  }, [triggerRef, autoFocus]);
  useEffect(() => {
    const isNestedMenu = (target: EventTarget | null) => {
      const menu = target instanceof Element && target.closest(
        ".composer-field-select-menu, .custom-select-menu, .custom-combobox-menu, .model-cascade-panel, .composer-main-model-picker, .composer-bash-review-popover",
      );
      return menu && menu !== panelRef.current;
    };
    const pointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef?.current?.contains(target) || isNestedMenu(target))
        return;
      onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !isNestedMenu(event.target)) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("pointerdown", pointer);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", pointer);
      document.removeEventListener("keydown", key);
    };
  }, [onClose, triggerRef]);
  return createPortal(
    <div
      ref={panelRef}
      id={id}
      className={`composer-codex-popover composer-above-panel ${className}`}
      role={role}
      aria-label={label}
      style={{ ...style, ...(zIndex !== undefined ? { zIndex } : {}) }}
    >
      {children}
    </div>,
    anchorRef.current?.closest("dialog[open]") ?? document.body,
  );
}
