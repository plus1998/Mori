import { useTranslation } from "react-i18next";
import { Terminal } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { AcpAvailableCommand } from "@eco/shared";
import type { SkillInfo } from "../shared/skills";
import { formatSkillDisplayName } from "./composer-skills";
import { layoutSlashMenu, SkillMenuRow } from "./composer-skills-ui";
import { highlightQueryInLabel, type SkillFuzzyMatch } from "./skill-fuzzy";

interface ComposerSkillsSlashMenuProps {
  open: boolean;
  query: string;
  skills: readonly SkillInfo[];
  matches: readonly SkillFuzzyMatch[];
  acpCommands?: readonly AcpAvailableCommand[];
  activeIndex: number;
  anchorRef: RefObject<HTMLElement | null>;
  onActiveIndexChange: (index: number) => void;
  onSelect: (skill: SkillInfo) => void;
  onSelectAcpCommand?: (command: AcpAvailableCommand) => void;
  onClose: () => void;
}

export function ComposerSkillsSlashMenu({
  open,
  query,
  skills,
  matches,
  acpCommands = [],
  activeIndex,
  anchorRef,
  onActiveIndexChange,
  onSelect,
  onSelectAcpCommand,
  onClose,
}: ComposerSkillsSlashMenuProps) {
  const { t }=useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const totalCount = matches.length + acpCommands.length;

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) {
      return;
    }
    setPanelStyle(layoutSlashMenu(anchor));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition, totalCount]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) {
        return;
      }
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, anchorRef]);

  useEffect(() => {
    if (!open || totalCount === 0) {
      return;
    }
    const row = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    row?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, totalCount]);

  if (!open) {
    return null;
  }

  const emptyMessage =
    skills.length === 0 && acpCommands.length === 0
      ? t("desktopGlobal.skills.empty")
      : query.trim()
        ? t("desktopGlobal.skills.noMatches")
        : t("desktopGlobal.skills.search");

  return createPortal(
    <div
      ref={panelRef}
      className="composer-skill-menu"
      role="listbox"
      aria-label={t("desktopGlobal.skills.select")}
      style={panelStyle}
      onMouseDown={(event) => event.preventDefault()}
    >
      {totalCount === 0 ? (
        <p className="composer-skill-menu-empty">{emptyMessage}</p>
      ) : (
        <ul ref={listRef} className="composer-skill-menu-list">
          {matches.map((match, index) => {
            const displayName = formatSkillDisplayName(match.skill.name, match.skill);
            const titleParts = highlightQueryInLabel(query, displayName);
            return (
              <SkillMenuRow
                key={match.skill.skillFilePath}
                active={index === activeIndex}
                description={match.skill.description}
                source={match.skill.source}
                onHover={() => onActiveIndexChange(index)}
                onSelect={() => onSelect(match.skill)}
                title={
                  <>
                    {titleParts.map((part, partIndex) =>
                      part.match ? (
                        <strong key={partIndex} className="composer-skill-menu-match">
                          {part.text}
                        </strong>
                      ) : (
                        <span key={partIndex}>{part.text}</span>
                      ),
                    )}
                  </>
                }
              />
            );
          })}
          {acpCommands.map((command, cmdIndex) => {
            const index = matches.length + cmdIndex;
            const active = index === activeIndex;
            const titleParts = highlightQueryInLabel(query, `/${command.name}`);
            const subtitle = [command.description, command.inputHint].filter(Boolean).join(" · ");
            return (
              <li key={`acp-cmd:${command.name}`}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={active ? "composer-skill-menu-item is-active" : "composer-skill-menu-item"}
                  onMouseEnter={() => onActiveIndexChange(index)}
                  onClick={() => onSelectAcpCommand?.(command)}
                >
                  <span className="composer-skill-menu-icon" aria-hidden>
                    <Terminal size={16} />
                  </span>
                  <span className="composer-skill-menu-text">
                    <span className="composer-skill-menu-title">
                      {titleParts.map((part, partIndex) =>
                        part.match ? (
                          <strong key={partIndex} className="composer-skill-menu-match">
                            {part.text}
                          </strong>
                        ) : (
                          <span key={partIndex}>{part.text}</span>
                        ),
                      )}
                    </span>
                    {subtitle ? <span className="composer-skill-menu-desc">{subtitle}</span> : null}
                  </span>
                  <span className="composer-skill-badge">ACP</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>,
    document.body,
  );
}
