import { UserFacingErrorText } from "./UserFacingErrorText";
import { Users } from "lucide-react";
import { type RefObject, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AntigravityAgentsRosterCardBody, type AntigravityAgentsRosterCardBodyProps } from "./AntigravityAgentsRosterCardBody";
import { ComposerAbovePanel } from "./ComposerAbovePanel";
import { ComposerHoverTooltip } from "./ComposerHoverTooltip";
import { COMPOSER_TOOLBAR_ICON_PX, COMPOSER_TOOLBAR_ICON_STROKE } from "./composer-icon-metrics";

interface Props {
  open: boolean;
  showTrigger: boolean;
  plusTriggerRef: RefObject<HTMLButtonElement | null>;
  dockAnchorRef: RefObject<HTMLElement | null>;
  roster?: AntigravityAgentsRosterCardBodyProps | undefined;
  error?: string | undefined;
  onRefresh: () => void;
  onOpenChange: (open: boolean) => void;
}

/** The same native-role surface is reached from the draft toolbar or the conversation's + menu. */
export function ComposerAntigravityAgents({
  open, showTrigger, plusTriggerRef, dockAnchorRef, roster, error, onRefresh, onOpenChange,
}: Props) {
  const { t } = useTranslation();
  const draftTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = showTrigger ? draftTriggerRef : plusTriggerRef;
  const label = t("composer.subagents");
  return <>
    {showTrigger ? (
      <span className="composer-agents-control">
        <ComposerHoverTooltip content={label} disabled={open}>
          <button
            ref={draftTriggerRef}
            type="button"
            className={`composer-context-trigger composer-agents-trigger${open ? " is-active" : ""}`}
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? "composer-antigravity-agents" : undefined}
            onClick={() => onOpenChange(!open)}
          >
            <Users size={COMPOSER_TOOLBAR_ICON_PX} strokeWidth={COMPOSER_TOOLBAR_ICON_STROKE}
              className="composer-context-trigger-icon" aria-hidden />
            <span className="composer-context-trigger-label">{label}</span>
          </button>
        </ComposerHoverTooltip>
      </span>
    ) : null}
    {open ? (
      <ComposerAbovePanel
        id="composer-antigravity-agents"
        anchorRef={showTrigger ? draftTriggerRef : dockAnchorRef}
        triggerRef={triggerRef}
        className="composer-agents-popover composer-antigravity-popover"
        label={label}
        width={360}
        fitWindow
        minHeight={190}
        onClose={() => {
          if (document.activeElement?.closest("#composer-antigravity-agents")) {
            triggerRef.current?.focus({ preventScroll: true });
          }
          onOpenChange(false);
        }}
      >
        {roster ? <AntigravityAgentsRosterCardBody {...roster} heading={label} /> : (
          <>
          <div className="composer-agents-popover-header" tabIndex={-1} data-panel-autofocus><span>{label}</span></div>
          <div className="composer-agents-list">
            <div className="composer-agent-row">
              <span role={error ? "alert" : "status"}><UserFacingErrorText error={error || t("composer.antigravityRolesLoading")} /></span>
              {error ? <button type="button" className="agy-roster-button" onClick={onRefresh}>
                {t("composer.antigravityRolesRetry")}
              </button> : null}
            </div>
          </div>
          </>
        )}
      </ComposerAbovePanel>
    ) : null}
  </>;
}
