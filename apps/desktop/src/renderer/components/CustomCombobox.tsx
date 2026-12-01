import { Check, ChevronDown } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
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

export interface CustomComboboxOption {
  value: string;
  label?: string | undefined;
}

export interface CustomComboboxProps {
  id?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  options: readonly CustomComboboxOption[];
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  maxLength?: number | undefined;
  inputMode?: "none" | "text" | "tel" | "url" | "email" | "numeric" | "decimal" | "search" | undefined;
  className?: string | undefined;
  inputClassName?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-invalid"?: boolean | "true" | "false" | undefined;
  onBlur?: ((value: string) => void) | undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

const VIEWPORT_MARGIN = 8;
const MENU_GAP = 6;
const ESTIMATED_ROW_HEIGHT = 32;
const MAX_MENU_HEIGHT = 280;

/**
 * Editable combobox that replaces native `<input list="...">` + `<datalist>`
 * with a theme-aware floating suggestion menu.
 */
export function CustomCombobox({
  id,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  required,
  maxLength,
  inputMode,
  className,
  inputClassName,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  onBlur,
}: CustomComboboxProps) {
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [open, setOpen] = useState(false);
  const [filterEnabled, setFilterEnabled] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>(() => ({ visibility: "hidden" }));
  const [menuDirection, setMenuDirection] = useState<"below" | "above">("below");

  const filteredOptions = useMemo(() => {
    const query = filterEnabled ? value.trim().toLowerCase() : "";
    if (!query) return options;
    return options.filter((opt) => {
      const label = (opt.label ?? opt.value).toLowerCase();
      return opt.value.toLowerCase().includes(query) || label.includes(query);
    });
  }, [filterEnabled, options, value]);

  const computeMenuPosition = useCallback(() => {
    const anchor = wrapRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const availableWidth = Math.max(120, viewportWidth - VIEWPORT_MARGIN * 2);
    const width = Math.min(availableWidth, Math.max(rect.width, 160));
    const left = clamp(
      rect.left,
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - width),
    );

    const estimatedHeight = Math.min(
      MAX_MENU_HEIGHT,
      Math.max(1, filteredOptions.length) * ESTIMATED_ROW_HEIGHT + 14,
    );
    const spaceBelow = viewportHeight - rect.bottom - VIEWPORT_MARGIN - MENU_GAP;
    const spaceAbove = rect.top - VIEWPORT_MARGIN - MENU_GAP;
    const placeAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const availableSpace = Math.max(64, Math.floor(placeAbove ? spaceAbove : spaceBelow));
    const maxHeight = Math.min(MAX_MENU_HEIGHT, availableSpace);

    setMenuDirection(placeAbove ? "above" : "below");
    setMenuStyle({
      position: "fixed",
      left,
      width,
      maxHeight,
      ...(placeAbove
        ? { bottom: viewportHeight - rect.top + MENU_GAP, top: "auto" }
        : { top: rect.bottom + MENU_GAP, bottom: "auto" }),
    });
  }, [filteredOptions.length]);

  const closePanel = useCallback(() => {
    const panel = panelRef.current;
    if (panel && typeof panel.hidePopover === "function") {
      try {
        if (panel.matches(":popover-open")) panel.hidePopover();
      } catch {
        // ignore
      }
    }
    setOpen(false);
    setActiveIndex(-1);
  }, []);

  const isDisabled = useCallback(() => {
    if (disabled) return true;
    const input = inputRef.current;
    if (!input) return false;
    try {
      return input.matches(":disabled");
    } catch {
      return input.disabled;
    }
  }, [disabled]);

  const openPanel = useCallback(
    (shouldFilter: boolean) => {
      if (isDisabled() || options.length === 0) return;
      const targetDialog = wrapRef.current?.closest("dialog[open]") as HTMLElement | null;
      setPortalTarget(targetDialog ?? document.body);
      setFilterEnabled(shouldFilter);
      computeMenuPosition();
      setOpen(true);
    },
    [computeMenuPosition, isDisabled, options.length],
  );

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (panel && typeof panel.showPopover === "function") {
      try {
        if (!panel.matches(":popover-open")) panel.showPopover();
      } catch {
        // ignore
      }
    }
    computeMenuPosition();

    const handleResize = () => computeMenuPosition();
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
        closePanel();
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
          if (panel.matches(":popover-open")) panel.hidePopover();
        } catch {
          // ignore
        }
      }
    };
  }, [closePanel, computeMenuPosition, open]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || wrapRef.current?.contains(target)) return;
      closePanel();
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closePanel();
      }
    }
    document.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [closePanel, open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  function selectOption(option: CustomComboboxOption) {
    onChange(option.value);
    closePanel();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openPanel(false);
        setActiveIndex(0);
      } else if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openPanel(false);
        setActiveIndex(filteredOptions.length - 1);
      } else if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? filteredOptions.length - 1 : prev - 1));
      }
    } else if (event.key === "Enter") {
      if (open && activeIndex >= 0 && filteredOptions[activeIndex]) {
        event.preventDefault();
        selectOption(filteredOptions[activeIndex]);
      } else if (open) {
        closePanel();
      }
    } else if (event.key === "Tab") {
      closePanel();
    }
  }

  const showMenu = open && filteredOptions.length > 0 && portalTarget;

  return (
    <div ref={wrapRef} className={["custom-combobox", className].filter(Boolean).join(" ")}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        maxLength={maxLength}
        inputMode={inputMode}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        aria-autocomplete="list"
        aria-expanded={Boolean(showMenu)}
        aria-controls={showMenu ? menuId : undefined}
        className={["custom-combobox-input", options.length > 0 ? "has-toggle" : "", inputClassName]
          .filter(Boolean)
          .join(" ")}
        onFocus={() => {
          if (options.length > 0 && !open) {
            openPanel(false);
          }
        }}
        onChange={(event) => {
          onChange(event.target.value);
          if (options.length > 0) {
            if (!open) openPanel(true);
            else setFilterEnabled(true);
            setActiveIndex(-1);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          const related = event.relatedTarget as Node | null;
          if (related && (panelRef.current?.contains(related) || wrapRef.current?.contains(related))) {
            return;
          }
          onBlur?.(event.target.value);
        }}
      />
      {options.length > 0 ? (
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-hidden="true"
          className="custom-combobox-toggle"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            if (open) {
              closePanel();
            } else {
              inputRef.current?.focus();
              openPanel(false);
            }
          }}
        >
          <ChevronDown
            size={14}
            strokeWidth={1.9}
            className={open ? "custom-select-chevron is-open" : "custom-select-chevron"}
          />
        </button>
      ) : null}
      {showMenu
        ? createPortal(
            <div
              id={menuId}
              ref={panelRef}
              popover="manual"
              data-direction={menuDirection}
              className="custom-select-menu custom-combobox-menu"
              role="listbox"
              style={menuStyle}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="custom-select-menu-list" role="none">
                {filteredOptions.map((option, index) => {
                  const isSelected = option.value === value;
                  const isActive = index === activeIndex;
                  const showSecondary = Boolean(option.label && option.label !== option.value);
                  return (
                    <button
                      key={`${index}:${option.value}`}
                      ref={(node) => {
                        optionRefs.current[index] = node;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      className={[
                        "custom-select-option",
                        isSelected ? "is-selected" : "",
                        isActive ? "is-active" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      title={option.label ?? option.value}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => selectOption(option)}
                    >
                      <span className="custom-select-option-body">
                        <span className="custom-select-option-label">{option.label ?? option.value}</span>
                        {showSecondary ? (
                          <span className="custom-select-option-sublabel">{option.value}</span>
                        ) : null}
                      </span>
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
        : null}
    </div>
  );
}
