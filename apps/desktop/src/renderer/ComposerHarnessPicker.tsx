import { formatUserFacingError } from "./user-facing-error";
import { UserFacingErrorText } from "./UserFacingErrorText";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PREPARED_HARNESS_ERROR } from "../shared/thread-context-handoff";
import type { ComposerHarnessChoice, ComposerHarnessId } from "./composer-harness-options";
import "./composer-harness-picker.css";

export interface ComposerHarnessControl {
  current: ComposerHarnessId;
  choices: readonly ComposerHarnessChoice[];
  /** Existing conversations hand off only when the user sends another prompt. */
  existingConversation: boolean;
  unavailableReason?: string | undefined;
  onSelect: (choice: ComposerHarnessId) => Promise<void>;
  onOpen?: () => void;
}

export function ComposerModelPickerTopbar({
  harness,
  children,
  onSwitched,
}: {
  harness?: ComposerHarnessControl | undefined;
  children: ReactNode;
  onSwitched: () => void;
}) {
  if (!harness) return <>{children}</>;
  return (
    <ComposerHarnessTopbar {...harness} onSwitched={onSwitched}>
      {children}
    </ComposerHarnessTopbar>
  );
}

function ComposerHarnessTopbar({
  current,
  choices,
  existingConversation,
  unavailableReason,
  onSelect,
  onOpen,
  onSwitched,
  children,
}: ComposerHarnessControl & { children: ReactNode; onSwitched: () => void }) {
  const { t } = useTranslation();
  const menuId = useId();
  const descriptionId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const request = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<ComposerHarnessId>();
  const [error, setError] = useState<string>();
  const selected = choices.find((entry) => entry.id === current);

  function toggle(next: boolean, focusTrigger = false) {
    if (next) onOpen?.();
    setExpanded(next);
    if (!next && focusTrigger) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!expanded) return;
    const menu = menuRef.current;
    (
      menu?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      menu?.querySelector<HTMLButtonElement>("button")
    )?.focus();
  }, [expanded]);

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      toggle(false, true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (!expanded) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        toggle(true);
      }
      return;
    }
    event.preventDefault();
    const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    if (options.length === 0) return;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const target =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    options[target]?.focus();
  }

  async function choose(choice: ComposerHarnessChoice) {
    if (request.current) return;
    if (choice.id === current) {
      toggle(false, true);
      return;
    }
    if (choice.unavailableReason || unavailableReason) return;
    request.current = true;
    setPending(choice.id);
    setError(undefined);
    try {
      await onSelect(choice.id);
      setExpanded(false);
      onSwitched();
    } catch (cause) {
      const detail =
        cause instanceof Error
          ? cause.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "").trim()
          : "";
      const hint =
        detail === PREPARED_HARNESS_ERROR.modelUnavailable
          ? t("composer.harness.prepareModel")
          : detail === PREPARED_HARNESS_ERROR.routeChanged
            ? t("composer.harness.routeChanged")
            : detail === PREPARED_HARNESS_ERROR.antigravityNotReady
              ? t("composer.harness.prepareAntigravityModel")
              : detail === PREPARED_HARNESS_ERROR.grokNotReady
                ? t("composer.harness.prepareGrokAccount")
                : formatUserFacingError(cause, { translate: t });
      setError(`${t("composer.harness.switchFailed", { harness: choice.label })}${hint ? ` ${hint}` : ""}`);
    } finally {
      request.current = false;
      setPending(undefined);
    }
  }

  return (
    <div className="composer-model-picker-topbar">
      <div className="composer-model-picker-header-line">
        {selected && (
          // biome-ignore lint/a11y/noStaticElementInteractions: delegates arrow and Escape handling to the nested menu and trigger.
          <div
            className="composer-harness-picker"
            onKeyDown={keyDown}
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                setExpanded(false);
            }}
          >
            <button
              ref={triggerRef}
              type="button"
              className="composer-harness-trigger"
              aria-haspopup="menu"
              aria-expanded={expanded}
              aria-controls={expanded ? menuId : undefined}
              aria-busy={pending !== undefined || undefined}
              aria-label={t("composer.harness.trigger", { harness: selected.label })}
              onClick={() => toggle(!expanded)}
            >
              <span className="composer-harness-trigger-caption">Harness</span>
              <img src={selected.iconSrc} alt="" aria-hidden />
              <span className="composer-harness-trigger-name">{selected.label}</span>
              {pending !== undefined ? (
                <LoaderCircle className="spinning" size={13} aria-hidden />
              ) : (
                <ChevronDown size={13} aria-hidden />
              )}
            </button>
            {expanded && (
              <div className="composer-harness-menu">
                <p className="composer-harness-note" id={descriptionId}>
                  {unavailableReason ??
                    t(existingConversation ? "composer.harness.currentThread" : "composer.harness.draft")}
                </p>
                <div
                  ref={menuRef}
                  id={menuId}
                  role="menu"
                  aria-label={t("composer.harness.select")}
                  aria-describedby={descriptionId}
                  className="composer-harness-options"
                >
                  {choices.map((choice) => {
                    const checked = current === choice.id;
                    const reason = checked ? undefined : (unavailableReason ?? choice.unavailableReason);
                    const blocked = Boolean(reason || pending !== undefined);
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        role="menuitemradio"
                        tabIndex={-1}
                        aria-checked={checked}
                        aria-disabled={blocked || undefined}
                        className="composer-harness-option"
                        onClick={() => void choose(choice)}
                      >
                        <img src={choice.iconSrc} alt="" aria-hidden />
                        <span className="composer-harness-option-copy">
                          <span>{choice.label}</span>
                          {reason && !unavailableReason && <small>{reason}</small>}
                        </span>
                        {checked && <Check size={14} aria-hidden />}
                        {pending === choice.id && <LoaderCircle className="spinning" size={13} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
        {children}
      </div>
      {error && (
        <p className="composer-harness-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      )}
    </div>
  );
}
