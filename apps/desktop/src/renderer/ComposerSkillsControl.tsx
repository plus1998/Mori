import { groupSkillsByPrefix } from "./mori-skills-groups";
import { Switch } from "./components/Switch";
import { ChevronRight, Sparkles } from "lucide-react";
import { Fragment, type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { SkillsEnabledSettings } from "../shared/composer-skills-settings";
import type { SkillInfo } from "../shared/skills";
import { ComposerHoverTooltip } from "./ComposerHoverTooltip";
import { composerFloatingStyleForAnchor } from "./composer-floating";
import { COMPOSER_TOOLBAR_ICON_PX, COMPOSER_TOOLBAR_ICON_STROKE } from "./composer-icon-metrics";

const SKILLS_POPOVER_MAX_HEIGHT = 440;

interface ComposerSkillsControlProps {
  skills: readonly SkillInfo[];
  enabledSettings: SkillsEnabledSettings;
  canEdit: boolean;
  saving?: boolean;
  compact?: boolean;
  onToggleSkill: (settingsKey: string, enabled: boolean) => void;
  onToggleSkills?: (skills: readonly SkillInfo[], enabled: boolean) => void;
}

interface ComposerSkillsRowsProps {
  skills: readonly SkillInfo[];
  enabledSettings: SkillsEnabledSettings;
  canEdit: boolean;
  saving?: boolean;
  onToggleSkill?: (settingsKey: string, enabled: boolean) => void;
  onToggleSkills?: (skills: readonly SkillInfo[], enabled: boolean) => void;
}

function ComposerSkillsRows({
  skills,
  enabledSettings,
  canEdit,
  saving,
  onToggleSkill,
  onToggleSkills,
}: ComposerSkillsRowsProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  function toggleGroup(id: string) {
    setCollapsed(current => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <>
      {(["project", "user"] as const).map((source) => {
        const scoped = skills.filter((skill) => skill.source === source);
        if (scoped.length === 0) return null;
        const groups = groupSkillsByPrefix(scoped);
        const hasGroups = groups.some(group => group.prefix !== "");
        return (
          <section key={source} className="composer-skills-scope">
            <h3>
              {source === "project" ? t("settings.models.editor.project") : t("settings.models.editor.user")}
            </h3>
            <div className="composer-agents-list">
              {groups.map(({ prefix, items }) => {
                const groupId = `${source}:${prefix}`;
                const expanded = !hasGroups || !collapsed.has(groupId);
                const label = prefix || t("moriUi.moriAssistant.skillsOther");
                const count = items.filter(skill => enabledSettings[skill.settingsKey ?? skill.skillFilePath]).length;
                const checked = count === items.length;
                const action = t(checked ? "composer.skills.disableAll" : "composer.skills.enableAll");
                return (
                  <Fragment key={prefix}>
                    {hasGroups && (
                      <div className="composer-skills-group-header">
                        <button
                          type="button"
                          className="composer-skills-group-disclosure"
                          aria-expanded={expanded}
                          onClick={() => toggleGroup(groupId)}
                        >
                          <ChevronRight size={15} strokeWidth={2.4} aria-hidden />
                          <span title={label}>{label}</span>
                          <span className="composer-skills-group-count">{count}/{items.length}</span>
                        </button>
                        <Switch
                          size="sm"
                          checked={checked}
                          disabled={!canEdit || saving || !onToggleSkills}
                          title={`${label} · ${action}`}
                          aria-label={`${label} · ${action}`}
                          onCheckedChange={next => onToggleSkills?.(items, next)}
                        />
                      </div>
                    )}
                    {expanded && items.map((skill) => {
                      const key = skill.settingsKey ?? skill.skillFilePath;
                      const enabled = enabledSettings[key] ?? false;
                      return (
                        <div key={key} className="composer-mcp-row">
                          <div className="composer-mcp-row-main">
                            <span className="composer-mcp-row-name">{skill.name}</span>
                            <span className="composer-mcp-row-transport">{skill.layout}</span>
                          </div>
                          <Switch
                            size="sm"
                            title={t(enabled ? "composer.enabledNamed" : "composer.disabledNamed", {
                              name: skill.name,
                            })}
                            checked={enabled}
                            disabled={!canEdit || saving || !onToggleSkill}
                            aria-label={t(enabled ? "composer.enabledAria" : "composer.disabledAria", {
                              name: skill.name,
                            })}
                            onCheckedChange={() => onToggleSkill?.(key, !enabled)}
                          />
                        </div>
                      );
                    })}
                  </Fragment>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}

export function ComposerSkillsCardBody(props: ComposerSkillsRowsProps) {
  const { t } = useTranslation();
  if (props.skills.length === 0) {
    return <p className="floating-workspace-card-empty">{t("composer.skills.empty")}</p>;
  }
  const enabledCount = props.skills.filter(
    (skill) => props.enabledSettings[skill.settingsKey ?? skill.skillFilePath],
  ).length;
  const allEnabled = enabledCount === props.skills.length;

  return (
    <div className="composer-skills-card-body is-embedded">
      {props.onToggleSkills ? (
        <div className="composer-skills-card-actions">
          <button
            type="button"
            className="composer-skills-toggle-all-btn"
            disabled={!props.canEdit || props.saving}
            onClick={() => props.onToggleSkills?.(props.skills, !allEnabled)}
          >
            {t(allEnabled ? "composer.skills.disableAll" : "composer.skills.enableAll")}
          </button>
        </div>
      ) : null}
      <ComposerSkillsRows {...props} />
    </div>
  );
}

export function ComposerSkillsControl({
  skills,
  enabledSettings,
  canEdit,
  saving,
  compact,
  onToggleSkill,
  onToggleSkills,
}: ComposerSkillsControlProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const enabledCount = skills.filter(
    (skill) => enabledSettings[skill.settingsKey ?? skill.skillFilePath],
  ).length;
  const allEnabled = skills.length > 0 && enabledCount === skills.length;
  const summary = `${enabledCount}/${skills.length}`;
  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const floating = composerFloatingStyleForAnchor(triggerRef.current, {
      width: 340,
      minHeight: 140,
      prefer: "above",
    });
    const availableMaxHeight =
      typeof floating.maxHeight === "number" ? floating.maxHeight : SKILLS_POPOVER_MAX_HEIGHT;
    setPanelStyle({
      ...floating,
      maxHeight: Math.min(SKILLS_POPOVER_MAX_HEIGHT, availableMaxHeight),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const handleScroll = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      updatePosition();
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  if (skills.length === 0) return null;
  const popover = open
    ? createPortal(
        <div
          ref={panelRef}
          className="composer-codex-popover composer-agents-popover composer-skills-popover"
          role="dialog"
          aria-label={t("composer.skills.title")}
          style={panelStyle}
        >
          <div className="composer-agents-popover-header">
            <span>{t("composer.skills.title")}</span>
            <div className="composer-skills-popover-header-actions">
              {onToggleSkills ? (
                <button
                  type="button"
                  className="composer-skills-toggle-all-btn"
                  disabled={!canEdit || saving}
                  onClick={() => onToggleSkills(skills, !allEnabled)}
                >
                  {t(allEnabled ? "composer.skills.disableAll" : "composer.skills.enableAll")}
                </button>
              ) : null}
              <span className="composer-skills-popover-summary">{summary}</span>
            </div>
          </div>
          <div className="composer-skills-popover-scroll">
            <ComposerSkillsRows
              skills={skills}
              enabledSettings={enabledSettings}
              canEdit={canEdit}
              {...(saving !== undefined && { saving })}
              onToggleSkill={onToggleSkill}
              {...(onToggleSkills && { onToggleSkills })}
            />
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <span className="composer-agents-control">
      <ComposerHoverTooltip content="Skills" disabled={open}>
        <button
          ref={triggerRef}
          type="button"
          className={[
            "composer-context-trigger",
            "composer-agents-trigger",
            compact ? "is-compact" : "",
            open ? "is-active" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          aria-label={t("composer.skills.configureSummary", { summary })}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (!open) updatePosition();
            setOpen((value) => !value);
          }}
        >
          <Sparkles
            size={COMPOSER_TOOLBAR_ICON_PX}
            strokeWidth={COMPOSER_TOOLBAR_ICON_STROKE}
            aria-hidden
            className="composer-context-trigger-icon"
          />
          {enabledCount > 0 ? <span className="composer-context-trigger-label">{enabledCount}</span> : null}
        </button>
      </ComposerHoverTooltip>
      {popover}
    </span>
  );
}
