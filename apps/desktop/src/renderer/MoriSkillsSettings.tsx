import { UserFacingErrorText } from "./UserFacingErrorText";
import { moriOperatorUiText } from "./mori-ui-copy";
import { FolderOpen, Globe, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { dedupeSkillsByName, type SkillInfo } from "../shared/skills";
import { SettingsButton, SettingsInput } from "./components/SettingsControls";
import { SettingsSection } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { groupSkillsByPrefix, skillMatchesQuery } from "./mori-skills-groups";

function desktopApi() {
  if (!window.eco) throw new Error(moriOperatorUiText("桌面连接尚未就绪，请重新打开 Mori。"));
  return window.eco;
}

const keyOf = (skill: SkillInfo) => skill.settingsKey ?? skill.skillFilePath;
const normalizePath = (value: string) => value.replace(/[\\/]+$/, "");

export function MoriSkillsSettings({
  workspacePath,
  selected,
  disabled,
  onToggle,
  onToggleMany,
}: {
  workspacePath: string;
  selected: readonly string[];
  disabled: boolean;
  onToggle: (key: string, checked: boolean) => void;
  onToggleMany?: ((keys: readonly string[], checked: boolean) => void) | undefined;
}) {
  const { t } = useTranslation();
  const [workspaceSkills, setWorkspaceSkills] = useState<SkillInfo[]>();
  const [globalSkills, setGlobalSkills] = useState<SkillInfo[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await desktopApi().listSkills(workspacePath);
      const expectedRoot = normalizePath(workspacePath);
      setWorkspaceSkills(
        dedupeSkillsByName(
          result.projectSkills.filter(
            (skill) => !skill.baseDir || normalizePath(skill.baseDir) === expectedRoot,
          ),
        ),
      );
      setGlobalSkills(result.userSkills);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [workspacePath]);

  useEffect(() => {
    void load();
  }, [load]);

  const trimmedQuery = query.trim();
  const visibleWorkspace = useMemo(
    () => (workspaceSkills ?? []).filter((skill) => skillMatchesQuery(skill, trimmedQuery)),
    [workspaceSkills, trimmedQuery],
  );
  const visibleGlobal = useMemo(
    () => (globalSkills ?? []).filter((skill) => skillMatchesQuery(skill, trimmedQuery)),
    [globalSkills, trimmedQuery],
  );
  const enabledSkills = useMemo(
    () => visibleGlobal.filter((skill) => selected.includes(keyOf(skill))),
    [visibleGlobal, selected],
  );
  const disabledSkills = useMemo(
    () => visibleGlobal.filter((skill) => !selected.includes(keyOf(skill))),
    [visibleGlobal, selected],
  );
  // Selected global Skills gone from disk: surfaced, never silently dropped.
  const missing = useMemo(
    () =>
      globalSkills
        ? selected.filter((key) => !globalSkills.some((skill) => keyOf(skill) === key))
        : [],
    [globalSkills, selected],
  );
  const visibleMissing = useMemo(
    () =>
      trimmedQuery
        ? missing.filter((key) => key.toLowerCase().includes(trimmedQuery.toLowerCase()))
        : missing,
    [missing, trimmedQuery],
  );

  const toggleMany = useCallback(
    (keys: readonly string[], checked: boolean) => {
      if (keys.length === 0) return;
      if (onToggleMany) {
        onToggleMany(keys, checked);
        return;
      }
      for (const key of keys) {
        onToggle(key, checked);
      }
    },
    [onToggle, onToggleMany],
  );

  const renderGroups = (skills: SkillInfo[], interactive: boolean): ReactNode => {
    const groups = groupSkillsByPrefix(skills);
    const hasSharedPrefix = groups.some((group) => group.prefix !== "");
    return (
      <div className="mori-skills-groups">
        {groups.map((group) => {
          const groupLabel = group.prefix || t("moriUi.moriAssistant.skillsOther");
          const groupKeys = group.items.map(keyOf);
          const allChecked = groupKeys.length > 0 && groupKeys.every((k) => selected.includes(k));
          return (
          <div className="mori-skills-prefix-group" key={group.prefix || "__other"}>
            {hasSharedPrefix ? (
              <div className="mori-skills-prefix-header">
                <span className="mori-skills-prefix-label">{groupLabel}</span>
                <span className="mori-skills-count">{group.items.length}</span>
                <span className="mori-skills-prefix-line" aria-hidden />
                {interactive ? (
                  <label
                    className="mori-toggle mori-skills-group-toggle"
                    title={
                      allChecked
                        ? moriOperatorUiText("关闭「{{v0}}」全部 {{v1}} 项", {v0: groupLabel, v1: group.items.length})
                        : moriOperatorUiText("启用「{{v0}}」全部 {{v1}} 项", {v0: groupLabel, v1: group.items.length})
                    }
                  >
                    <span>{allChecked ? moriOperatorUiText("全部关闭") : moriOperatorUiText("全部启用")}</span>
                    <Switch
                      size="sm"
                      checked={allChecked}
                      disabled={disabled}
                      onCheckedChange={(next) => toggleMany(groupKeys, next)}
                      aria-label={
                        allChecked
                          ? moriOperatorUiText("关闭 {{v0}} 全部 Skills", {v0: groupLabel})
                          : moriOperatorUiText("启用 {{v0}} 全部 Skills", {v0: groupLabel})
                      }
                    />
                  </label>
                ) : null}
              </div>
            ) : null}
            <ul className="mori-skills-grid">
              {group.items.map((skill) => {
                const key = keyOf(skill);
                const checked = selected.includes(key);
                const cardClassName = [
                  "mori-skill-card",
                  interactive ? (checked ? "is-enabled" : "is-disabled") : "is-readonly",
                ].join(" ");
                return (
                  <li className={cardClassName} key={key}>
                    <div className="mori-skill-card-header">
                      <span className="mori-skill-card-name" title={skill.name}>
                        {skill.name}
                      </span>
                      <div className="mori-skill-card-action">
                        {interactive ? (
                          <Switch
                            size="sm"
                            checked={checked}
                            disabled={disabled}
                            onCheckedChange={(next) => onToggle(key, next)}
                            aria-label={skill.name}
                          />
                        ) : (
                          <span className="mori-skills-readonly">
                            {t("moriUi.moriAssistant.skillsWorkspaceAlwaysOn")}
                          </span>
                        )}
                      </div>
                    </div>
                    {skill.description ? (
                      <p className="mori-skill-card-desc" title={skill.description}>
                        {skill.description}
                      </p>
                    ) : null}
                    {skill.layout ? (
                      <div className="mori-skill-card-footer">
                        <span className="mori-skill-card-tag">{skill.layout}</span>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
          );
        })}
      </div>
    );
  };

  return (
    <SettingsSection
      className="mori-settings-section mori-skills-section"
      title={t("moriUi.moriAssistant.skills")}
      description={t("moriUi.moriAssistant.skillsHint")}
    >
      {error ? (
        <p className="mori-error" role="alert">
          <UserFacingErrorText error={error} />
        </p>
      ) : null}

      <div className="mori-skills-toolbar">
        <div className="mori-skills-search-box">
          <Search size={14} className="mori-skills-search-icon" aria-hidden />
          <SettingsInput
            type="text"
            className="mori-skills-search-input"
            value={query}
            placeholder={t("moriUi.moriAssistant.skillsSearch")}
            aria-label={t("moriUi.moriAssistant.skillsSearch")}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="mori-skills-search-clear"
              aria-label={t("moriUi.moriAssistant.skillsClearSearch")}
              onClick={() => setQuery("")}
            >
              <X size={13} aria-hidden />
            </button>
          ) : null}
        </div>
        <SettingsButton
          variant="secondary"
          type="button"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={13} className={loading ? "spinning" : undefined} aria-hidden />
          {t("moriUi.moriAssistant.refreshSkills")}
        </SettingsButton>
      </div>

      <section className="mori-skills-scope">
        <div className="mori-skills-scope-header">
          <h3 className="mori-skills-heading" title={workspacePath}>
            <FolderOpen size={14} aria-hidden />
            {t("moriUi.moriAssistant.skillsProject")}
          </h3>
          {workspaceSkills ? (
            <span className="mori-skills-scope-meta">{visibleWorkspace.length}</span>
          ) : null}
        </div>
        <p className="mori-settings-note">{t("moriUi.moriAssistant.skillsProjectHint")}</p>
        {!workspaceSkills ? (
          <p className="mori-skills-empty">{t("moriUi.moriAssistant.loadingSkills")}</p>
        ) : visibleWorkspace.length ? (
          renderGroups(visibleWorkspace, false)
        ) : (
          <p className="mori-skills-empty">
            {t(
              trimmedQuery
                ? "moriUi.moriAssistant.skillsNoMatch"
                : "moriUi.moriAssistant.skillsNoProject",
            )}
          </p>
        )}
      </section>

      <section className="mori-skills-scope mori-skills-scope-global">
        <div className="mori-skills-scope-header">
          <h3 className="mori-skills-heading">
            <Globe size={14} aria-hidden />
            {t("moriUi.moriAssistant.skillsGlobal")}
          </h3>
          {globalSkills ? (
            <span className="mori-skills-scope-meta">
              {t("moriUi.moriAssistant.skillsGlobalSummary", {
                enabled: enabledSkills.length + visibleMissing.length,
                total: visibleGlobal.length + visibleMissing.length,
              })}
            </span>
          ) : null}
        </div>

        {!globalSkills ? (
          <p className="mori-skills-empty">{t("moriUi.moriAssistant.loadingSkills")}</p>
        ) : (
          <div className="mori-skills-state-split">
            <div className="mori-skills-bucket">
              <div className="mori-skills-bucket-header">
                <span className="mori-skills-bucket-dot is-enabled" aria-hidden />
                <span className="mori-skills-bucket-title is-enabled">
                  {t("moriUi.moriAssistant.skillsEnabledLabel")}
                </span>
                <span className="mori-skills-count">
                  {enabledSkills.length + visibleMissing.length}
                </span>
                {enabledSkills.length + visibleMissing.length > 0 ? (
                  <label
                    className="mori-toggle mori-skills-group-toggle is-bucket"
                    title={moriOperatorUiText("关闭当前列表全部已启用的 Skills")}
                  >
                    <span>{moriOperatorUiText("全部关闭")}</span>
                    <Switch
                      size="sm"
                      checked
                      disabled={disabled}
                      onCheckedChange={() =>
                        toggleMany([...enabledSkills.map(keyOf), ...visibleMissing], false)
                      }
                      aria-label={moriOperatorUiText("关闭当前列表全部已启用的 Skills")}
                    />
                  </label>
                ) : null}
              </div>
              {visibleMissing.length ? (
                <ul className="mori-skills-grid">
                  {visibleMissing.map((key) => (
                    <li className="mori-skill-card is-missing" key={key}>
                      <div className="mori-skill-card-header">
                        <span className="mori-skill-card-name">
                          {t("moriUi.moriAssistant.deletedSkill")}
                        </span>
                        <div className="mori-skill-card-action">
                          <Switch
                            size="sm"
                            checked
                            disabled={disabled}
                            onCheckedChange={() => onToggle(key, false)}
                            aria-label={t("moriUi.moriAssistant.deletedSkill")}
                          />
                        </div>
                      </div>
                      <p className="mori-skill-card-desc" title={key}>
                        {key} · {t("moriUi.moriAssistant.removeMissingSkillHint")}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
              {enabledSkills.length ? (
                renderGroups(enabledSkills, true)
              ) : visibleMissing.length ? null : (
                <p className="mori-skills-empty">
                  {t(
                    trimmedQuery
                      ? "moriUi.moriAssistant.skillsNoMatch"
                      : "moriUi.moriAssistant.skillsNoneEnabled",
                  )}
                </p>
              )}
            </div>

            <div className="mori-skills-bucket">
              <div className="mori-skills-bucket-header">
                <span className="mori-skills-bucket-dot" aria-hidden />
                <span className="mori-skills-bucket-title">
                  {t("moriUi.moriAssistant.skillsDisabledLabel")}
                </span>
                <span className="mori-skills-count">{disabledSkills.length}</span>
                {disabledSkills.length > 0 ? (
                  <label
                    className="mori-toggle mori-skills-group-toggle is-bucket"
                    title={moriOperatorUiText("启用当前列表全部未启用的 Skills")}
                  >
                    <span>{moriOperatorUiText("全部启用")}</span>
                    <Switch
                      size="sm"
                      checked={false}
                      disabled={disabled}
                      onCheckedChange={() => toggleMany(disabledSkills.map(keyOf), true)}
                      aria-label={moriOperatorUiText("启用当前列表全部未启用的 Skills")}
                    />
                  </label>
                ) : null}
              </div>
              {disabledSkills.length ? (
                renderGroups(disabledSkills, true)
              ) : (
                <p className="mori-skills-empty">
                  {t(
                    trimmedQuery
                      ? "moriUi.moriAssistant.skillsNoMatch"
                      : globalSkills.length
                        ? "moriUi.moriAssistant.skillsAllEnabled"
                        : "moriUi.moriAssistant.noSkills",
                  )}
                </p>
              )}
            </div>
          </div>
        )}
      </section>
    </SettingsSection>
  );
}
