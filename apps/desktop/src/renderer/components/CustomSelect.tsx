import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  type CSSProperties,
  Fragment,
  isValidElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import "./custom-select.css";

export interface CustomSelectChangeEvent {
  target: { value: string };
  currentTarget: { value: string };
}

export interface CustomSelectOptionItem {
  value: string;
  label: string;
  disabled: boolean;
  groupLabel?: string | undefined;
}

export interface CustomSelectProps {
  id?: string | undefined;
  name?: string | undefined;
  value?: string | number | readonly string[] | undefined;
  defaultValue?: string | number | undefined;
  onChange?: ((event: CustomSelectChangeEvent) => void) | undefined;
  onValueChange?: ((value: string) => void) | undefined;
  disabled?: boolean | undefined;
  autoFocus?: boolean | undefined;
  className?: string | undefined;
  menuClassName?: string | undefined;
  style?: CSSProperties | undefined;
  title?: string | undefined;
  placeholder?: string | undefined;
  /** Override the label shown inside the trigger button (when it differs from menu option text). */
  displayLabel?: ReactNode | undefined;
  /** Hide the built-in chevron icon (for overlay pickers that render their own indicator). */
  hideChevron?: boolean | undefined;
  /** Preferred dropdown placement relative to trigger. Defaults to "below". */
  placement?: "below" | "above" | "auto" | undefined;
  /** Minimum width of the floating menu in pixels. */
  menuMinWidth?: number | undefined;
  /** Horizontal alignment of the floating menu relative to trigger. Defaults to "start". */
  menuAlign?: "start" | "end" | undefined;
  ref?: Ref<HTMLButtonElement> | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  "aria-invalid"?: boolean | "true" | "false" | undefined;
  "aria-busy"?: boolean | "true" | "false" | undefined;
  "data-variant"?: string | undefined;
  "data-panel-autofocus"?: boolean | string | undefined;
  children?: ReactNode | undefined;
}

interface ParsedOptionEntry {
  kind: "option";
  option: CustomSelectOptionItem;
  index: number;
}

interface ParsedGroupHeader {
  kind: "group";
  label: string;
  key: string;
}

type ParsedMenuEntry = ParsedOptionEntry | ParsedGroupHeader;

function textFromReactNode(node: ReactNode): string {
  if (node == null || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textFromReactNode).join("");
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return textFromReactNode(node.props.children);
  }
  return "";
}

export function parseSelectChildren(children: ReactNode): {
  options: CustomSelectOptionItem[];
  entries: ParsedMenuEntry[];
} {
  const options: CustomSelectOptionItem[] = [];
  const entries: ParsedMenuEntry[] = [];
  let groupCount = 0;

  function visit(node: ReactNode, groupLabel?: string, groupDisabled = false) {
    for (const child of Children.toArray(node)) {
      if (!isValidElement(child)) {
        continue;
      }
      if (child.type === Fragment) {
        visit((child.props as { children?: ReactNode }).children, groupLabel, groupDisabled);
        continue;
      }
      if (child.type === "optgroup") {
        const props = child.props as { label?: string; disabled?: boolean; children?: ReactNode };
        const label = props.label == null ? "" : String(props.label);
        const disabled = groupDisabled || Boolean(props.disabled);
        const before = options.length;
        const headerIndex = entries.length;
        if (label) {
          entries.push({ kind: "group", label, key: `group-${groupCount++}-${label}` });
        }
        visit(props.children, label || groupLabel, disabled);
        if (label && options.length === before) {
          entries.splice(headerIndex, 1);
        }
        continue;
      }
      if (child.type === "option") {
        const props = child.props as {
          value?: string | number | readonly string[];
          disabled?: boolean;
          children?: ReactNode;
        };
        const label = textFromReactNode(props.children);
        const value =
          props.value === undefined
            ? label
            : Array.isArray(props.value)
              ? String(props.value[0] ?? "")
              : String(props.value);
        const option: CustomSelectOptionItem = {
          value,
          label,
          disabled: groupDisabled || Boolean(props.disabled),
          groupLabel,
        };
        const index = options.length;
        options.push(option);
        entries.push({ kind: "option", option, index });
      }
    }
  }

  visit(children);
  return { options, entries };
}

function normalizeValue(value: CustomSelectProps["value"]): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value[0] == null ? "" : String(value[0]);
  return String(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

function findNextEnabledIndex(
  options: readonly CustomSelectOptionItem[],
  startIndex: number,
  direction: 1 | -1,
): number {
  const len = options.length;
  if (len === 0) return -1;
  for (let step = 0; step < len; step++) {
    const idx = (startIndex + direction * step + len) % len;
    if (!options[idx]?.disabled) {
      return idx;
    }
  }
  return -1;
}

const VIEWPORT_MARGIN = 8;
const MENU_GAP = 6;
const ESTIMATED_ROW_HEIGHT = 32;
const ESTIMATED_GROUP_HEIGHT = 24;
const MENU_VERTICAL_PADDING = 14;
const MIN_MENU_HEIGHT = 88;
const MAX_MENU_HEIGHT = 340;

export function CustomSelect({
  id,
  name,
  value,
  defaultValue,
  onChange,
  onValueChange,
  disabled,
  autoFocus,
  className,
  menuClassName,
  style,
  title,
  placeholder,
  displayLabel,
  hideChevron = false,
  placement = "below",
  menuMinWidth,
  menuAlign = "start",
  ref,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  "aria-busy": ariaBusy,
  "data-variant": dataVariant,
  "data-panel-autofocus": dataPanelAutofocus,
  children,
}: CustomSelectProps) {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeaheadRef = useRef<{ buffer: string; timer: number | undefined }>({
    buffer: "",
    timer: undefined,
  });

  const { options, entries } = useMemo(() => parseSelectChildren(children), [children]);
  const controlledValue = normalizeValue(value);
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() =>
    defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? ""),
  );
  const currentValue = controlledValue !== undefined ? controlledValue : uncontrolledValue;

  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>(() => ({ visibility: "hidden" }));
  const [menuDirection, setMenuDirection] = useState<"below" | "above">("below");

  const selectedIndex = useMemo(
    () => options.findIndex((option) => option.value === currentValue),
    [options, currentValue],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const hasEnabledOptions = useMemo(() => options.some((option) => !option.disabled), [options]);

  const resolvedLabel = displayLabel ?? selectedOption?.label ?? placeholder ?? "";
  const isPlaceholder = !selectedOption || (selectedOption.disabled && selectedOption.value === "");

  const setTriggerNode = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      assignRef(ref, node);
    },
    [ref],
  );

  const computeMenuPosition = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor || typeof window === "undefined") {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const availableWidth = Math.max(120, viewportWidth - VIEWPORT_MARGIN * 2);

    const minWidth = Math.min(
      availableWidth,
      Math.max(rect.width, menuMinWidth ?? Math.min(148, availableWidth)),
    );
    const maxWidth = Math.min(availableWidth, Math.max(rect.width, 380));

    const panelMeasuredWidth = panelRef.current?.getBoundingClientRect().width;
    const effectiveWidth = panelMeasuredWidth
      ? Math.min(maxWidth, Math.max(minWidth, panelMeasuredWidth))
      : minWidth;

    const rawLeft = menuAlign === "end" ? rect.right - effectiveWidth : rect.left;
    const left = clamp(
      rawLeft,
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - effectiveWidth),
    );

    const groupCount = entries.length - options.length;
    const estimatedHeight = Math.min(
      MAX_MENU_HEIGHT,
      options.length * ESTIMATED_ROW_HEIGHT + groupCount * ESTIMATED_GROUP_HEIGHT + MENU_VERTICAL_PADDING,
    );
    const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN - MENU_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - MENU_GAP;

    let placeAbove: boolean;
    if (placement === "above") {
      placeAbove = spaceAbove >= Math.min(estimatedHeight, MIN_MENU_HEIGHT) || spaceAbove >= spaceBelow;
    } else if (placement === "auto") {
      placeAbove = spaceBelow < Math.min(estimatedHeight, MIN_MENU_HEIGHT) && spaceAbove > spaceBelow;
    } else {
      // "below": prefer below unless it cannot fit and above has more space
      placeAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    }

    const availableSpace = Math.max(64, Math.floor(placeAbove ? spaceAbove : spaceBelow));
    const maxHeight = Math.min(MAX_MENU_HEIGHT, availableSpace);

    setMenuDirection(placeAbove ? "above" : "below");
    setMenuStyle({
      position: "fixed",
      left,
      minWidth,
      maxWidth,
      maxHeight,
      ...(placeAbove
        ? { bottom: viewportHeight - rect.top + MENU_GAP, top: "auto" }
        : { top: rect.bottom + MENU_GAP, bottom: "auto" }),
    });
  }, [entries.length, menuAlign, menuMinWidth, options.length, placement]);

  const closePanel = useCallback((restoreFocus: boolean) => {
    const panel = panelRef.current;
    if (panel && typeof panel.hidePopover === "function") {
      try {
        if (panel.matches(":popover-open")) {
          panel.hidePopover();
        }
      } catch {
        // Ignore if already detached or closed
      }
    }
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  const isTriggerDisabled = useCallback(() => {
    if (disabled) return true;
    const node = triggerRef.current;
    if (!node) return false;
    try {
      return node.matches(":disabled");
    } catch {
      return node.disabled;
    }
  }, [disabled]);

  const openPanel = useCallback(() => {
    if (isTriggerDisabled() || !hasEnabledOptions) {
      return;
    }
    const targetDialog = triggerRef.current?.closest("dialog[open]") as HTMLElement | null;
    setPortalTarget(targetDialog ?? document.body);
    const initialIndex =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : findNextEnabledIndex(options, 0, 1);
    setFocusedIndex(initialIndex);
    computeMenuPosition();
    setOpen(true);
  }, [computeMenuPosition, hasEnabledOptions, isTriggerDisabled, options, selectedIndex]);

  const commit = useCallback(
    (option: CustomSelectOptionItem) => {
      if (option.disabled) return;
      if (controlledValue === undefined) {
        setUncontrolledValue(option.value);
      }
      closePanel(true);
      if (option.value !== currentValue) {
        onValueChange?.(option.value);
        onChange?.({
          target: { value: option.value },
          currentTarget: { value: option.value },
        });
      }
    },
    [closePanel, controlledValue, currentValue, onChange, onValueChange],
  );

  // Elevate into top-layer via Popover API (survives dialog.showModal() & overflow:hidden)
  // and measure actual rendered width to clamp right edge accurately.
  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel && typeof panel.showPopover === "function") {
      try {
        if (!panel.matches(":popover-open")) {
          panel.showPopover();
        }
      } catch {
        // Fallback to fixed z-index positioning if Popover API rejects
      }
    }
    computeMenuPosition();

    const handleResize = () => computeMenuPosition();
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) {
        return;
      }
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
        closePanel(false);
        return;
      }
      computeMenuPosition();
    };

    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
      if (panel && typeof panel.hidePopover === "function") {
        try {
          if (panel.matches(":popover-open")) {
            panel.hidePopover();
          }
        } catch {
          // Ignore detached element
        }
      }
    };
  }, [closePanel, computeMenuPosition, open]);

  // Focus the active option when opened or when focusedIndex changes
  useEffect(() => {
    if (!open || focusedIndex < 0) return;
    const frame = requestAnimationFrame(() => {
      const button = optionRefs.current[focusedIndex];
      if (button) {
        button.focus({ preventScroll: true });
        button.scrollIntoView({ block: "nearest" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedIndex, open]);

  // Close when disabled becomes true while open
  useEffect(() => {
    if (open && disabled) {
      closePanel(false);
    }
  }, [closePanel, disabled, open]);

  // Outside click & Escape handling
  useEffect(() => {
    if (!open) return;

    function isAssociatedLabel(target: Node): boolean {
      const trigger = triggerRef.current;
      if (!trigger) return false;
      const enclosingLabel = trigger.closest("label");
      if (enclosingLabel?.contains(target)) {
        return true;
      }
      if (id && typeof CSS !== "undefined" && typeof CSS.escape === "function") {
        const htmlForLabel = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (htmlForLabel?.contains(target)) {
          return true;
        }
      }
      return false;
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        panelRef.current?.contains(target) ||
        triggerRef.current?.contains(target) ||
        isAssociatedLabel(target)
      ) {
        return;
      }
      closePanel(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePanel(true);
      } else if (event.key === "Tab") {
        closePanel(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [closePanel, id, open]);

  useEffect(() => {
    const state = typeaheadRef.current;
    return () => {
      if (state.timer !== undefined) {
        window.clearTimeout(state.timer);
      }
    };
  }, []);

  function handleTypeahead(key: string) {
    if (key.length !== 1 || key === " ") return;
    const state = typeaheadRef.current;
    state.buffer = (state.buffer + key).toLowerCase();
    if (state.timer !== undefined) {
      window.clearTimeout(state.timer);
    }
    state.timer = window.setTimeout(() => {
      state.buffer = "";
      state.timer = undefined;
    }, 800);

    const start = focusedIndex >= 0 ? focusedIndex : 0;
    for (let step = 0; step < options.length; step++) {
      const idx = (start + step) % options.length;
      const opt = options[idx];
      if (opt && !opt.disabled && opt.label.toLowerCase().startsWith(state.buffer)) {
        setFocusedIndex(idx);
        return;
      }
    }
  }

  function handleOptionKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = findNextEnabledIndex(options, index + 1, 1);
      if (next >= 0) setFocusedIndex(next);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = findNextEnabledIndex(options, index - 1, -1);
      if (prev >= 0) setFocusedIndex(prev);
    } else if (event.key === "Home") {
      event.preventDefault();
      const first = findNextEnabledIndex(options, 0, 1);
      if (first >= 0) setFocusedIndex(first);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = findNextEnabledIndex(options, options.length - 1, -1);
      if (last >= 0) setFocusedIndex(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[index];
      if (option) commit(option);
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey) {
      handleTypeahead(event.key);
    }
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openPanel();
    }
  }

  const menuNode =
    open && portalTarget
      ? createPortal(
          <div
            id={menuId}
            ref={panelRef}
            popover="manual"
            data-direction={menuDirection}
            className={["custom-select-menu", menuClassName].filter(Boolean).join(" ")}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            style={menuStyle}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="custom-select-menu-list" role="none">
              {entries.map((entry) => {
                if (entry.kind === "group") {
                  return (
                    <div key={entry.key} className="custom-select-group-label" role="presentation">
                      {entry.label}
                    </div>
                  );
                }
                const { option, index } = entry;
                const isSelected = option.value === currentValue;
                return (
                  <button
                    key={`${index}:${option.value}`}
                    ref={(node) => {
                      optionRefs.current[index] = node;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    tabIndex={focusedIndex === index ? 0 : -1}
                    className={[
                      "custom-select-option",
                      isSelected ? "is-selected" : "",
                      option.disabled ? "is-disabled" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    title={option.label}
                    onMouseEnter={() => {
                      if (!option.disabled) {
                        setFocusedIndex(index);
                      }
                    }}
                    onKeyDown={(event) => handleOptionKeyDown(event, index)}
                    onClick={() => commit(option)}
                  >
                    <span className="custom-select-option-label">{option.label}</span>
                    {isSelected ? (
                      <Check size={14} strokeWidth={2} aria-hidden className="custom-select-option-check" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>,
          portalTarget,
        )
      : null;

  return (
    <>
      {name ? <input type="hidden" name={name} value={currentValue} disabled={disabled} /> : null}
      <button
        ref={setTriggerNode}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        autoFocus={autoFocus}
        data-custom-select="true"
        data-value={currentValue}
        data-variant={dataVariant}
        data-open={open ? "true" : "false"}
        data-panel-autofocus={dataPanelAutofocus ? true : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-busy={ariaBusy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={title ?? (typeof resolvedLabel === "string" ? resolvedLabel : undefined)}
        style={style}
        className={[
          "custom-select-trigger",
          open ? "is-open" : "",
          isPlaceholder ? "is-placeholder" : "",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          if (open) {
            closePanel(false);
          } else {
            openPanel();
          }
        }}
      >
        <span className="custom-select-trigger-label">{resolvedLabel}</span>
        {!hideChevron ? (
          <ChevronDown
            size={14}
            strokeWidth={1.9}
            aria-hidden
            className={open ? "custom-select-chevron is-open" : "custom-select-chevron"}
          />
        ) : null}
        <span className="custom-select-options" hidden aria-hidden="true">
          {options.map((option, index) => (
            <span
              key={`${index}:${option.value}`}
              data-option-value={option.value}
              data-option-selected={option.value === currentValue ? "true" : undefined}
              data-option-disabled={option.disabled ? "true" : undefined}
            >
              {option.label}
            </span>
          ))}
        </span>
      </button>
      {menuNode}
    </>
  );
}
