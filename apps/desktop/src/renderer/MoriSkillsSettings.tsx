import { FolderOpen, Globe, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { dedupeSkillsByName, type SkillInfo } from "../shared/skills";
import { SettingsButton, SettingsInput } from "./components/SettingsControls";
import { SettingsSection } from "./components/SettingsPage";
import { Switch } from "./components/Switch";
import { groupSkillsByPrefix, skillMatchesQuery } from "./mori-skills-groups";

function desktopApi() {
  if (!window.eco) throw new Error("桌面连接尚未就绪，请重新打开 Mori。");
  return window.eco;
}

const keyOf = (skill: SkillInfo) => skill.settingsKey ?? skill.skillFilePath;
const projectName = (projectPath: string) => projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath;

interface ProjectSkills {
  projectPath: string;
  skills: SkillInfo[];
}

export function MoriSkillsSettings({
  selected,
  projects,
  disabled,
  onToggle,
}: {
  selected: readonly string[];
  projects: readonly string[];
  disabled: boolean;
  onToggle: (key: string, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [globalSkills, setGlobalSkills] = useState<SkillInfo[]>();
  const [projectSkills, setProjectSkills] = useState<ProjectSkills[]>([]);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const projectsKey = projects.join("\n");

  const load = useCallback(async () => {
    setLoading(true);
    const failures: string[] = [];
    const message = (caught: unknown) => (caught instanceof Error ? caught.message : String(caught));
    try {
      try {
        setGlobalSkills((await desktopApi().listSkills()).userSkills);
      } catch (caught) {
        failures.push(message(caught));
      }
      const scanned = await Promise.all(
        projectsKey
          .split("\n")
          .filter(Boolean)
          .map(async (projectPath): Promise<ProjectSkills | undefined> => {
            try {
              const result = await desktopApi().listSkills(projectPath);
              return { projectPath, skills: dedupeSkillsByName(result.projectSkills) };
            } catch (caught) {
              failures.push(`${projectName(projectPath)}：${message(caught)}`);
              return undefined;
            }
          }),
      );
      setProjectSkills(scanned.filter((item): item is ProjectSkills => !!item && item.skills.length > 0));
      setErrors(failures);
    } finally {
      setLoading(false);
    }
  }, [projectsKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const trimmedQuery = query.trim();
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
  // Selected but gone from disk: surfaced, never silently dropped.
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
  const visibleProjects = useMemo(
    () =>
      projectSkills
        .map((project) => ({
          ...project,
          skills: project.skills.filter((skill) =>
            skillMatchesQuery(skill, trimmedQuery, projectName(project.projectPath)),
          ),
        }))
        .filter((project) => project.skills.length > 0),
    [projectSkills, trimmedQuery],
  );
  const totalProjectSkills = useMemo(
    () => visibleProjects.reduce((sum, project) => sum + project.skills.length, 0),
    [visibleProjects],
  );

  const renderGroups = (skills: SkillInfo[], interactive: boolean): ReactNode => {
    const groups = groupSkillsByPrefix(skills);
    const hasSharedPrefix = groups.some((group) => group.prefix !== "");
    return (
      <div className="mori-skills-groups">
        {groups.map((group) => (
          <div className="mori-skills-prefix-group" key={group.prefix || "__other"}>
            {hasSharedPrefix ? (
              <div className="mori-skills-prefix-header">
                <span className="mori-skills-prefix-label">
                  {group.prefix || t("moriUi.moriAssistant.skillsOther")}
                </span>
                <span className="mori-skills-count">{group.items.length}</span>
              </div>
            ) : null}
            <ul className="mori-skills-list">
              {group.items.map((skill) => {
                const key = keyOf(skill);
                const checked = selected.includes(key);
                return (
                  <li className="mori-skills-row" key={key}>
                    <div className="mori-skills-row-main">
                      <div className="mori-skills-row-title">
                        <span className="mori-skills-name" title={skill.name}>
                          {skill.name}
                        </span>
                        <span className="mori-skills-layout">{skill.layout}</span>
                      </div>
                      <p className="mori-skills-desc" title={skill.description}>
                        {skill.description}
                      </p>
                    </div>
                    <div className="mori-skills-row-action">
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
                          {t("moriUi.moriAssistant.skillsProjectReadonly")}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    );
  };

  return (
    <SettingsSection
      className="mori-settings-section mori-skills-section"
      title={t("moriUi.moriAssistant.skills")}
      description={t("moriUi.moriAssistant.skillsHint")}
    >
      {errors.map((error) => (
        <p className="mori-error" role="alert" key={error}>
          {error}
        </p>
      ))}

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
                <span className="mori-skills-bucket-title is-enabled">
                  {t("moriUi.moriAssistant.skillsEnabledLabel")}
                </span>
                <span className="mori-skills-count">
                  {enabledSkills.length + visibleMissing.length}
                </span>
              </div>
              {visibleMissing.length ? (
                <ul className="mori-skills-list">
                  {visibleMissing.map((key) => (
                    <li className="mori-skills-row is-missing" key={key}>
                      <div className="mori-skills-row-main">
                        <div className="mori-skills-row-title">
                          <span className="mori-skills-name">
                            {t("moriUi.moriAssistant.deletedSkill")}
                          </span>
                        </div>
                        <p className="mori-skills-desc" title={key}>
                          {key} · {t("moriUi.moriAssistant.removeMissingSkillHint")}
                        </p>
                      </div>
                      <div className="mori-skills-row-action">
                        <Switch
                          size="sm"
                          checked
                          disabled={disabled}
                          onCheckedChange={() => onToggle(key, false)}
                          aria-label={t("moriUi.moriAssistant.deletedSkill")}
                        />
                      </div>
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
                <span className="mori-skills-bucket-title">
                  {t("moriUi.moriAssistant.skillsDisabledLabel")}
                </span>
                <span className="mori-skills-count">{disabledSkills.length}</span>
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

      <section className="mori-skills-scope mori-skills-scope-project">
        <div className="mori-skills-scope-header">
          <h3 className="mori-skills-heading">
            <FolderOpen size={14} aria-hidden />
            {t("moriUi.moriAssistant.skillsProject")}
          </h3>
          <span className="mori-skills-scope-meta">{totalProjectSkills}</span>
        </div>
        <p className="mori-settings-note">{t("moriUi.moriAssistant.skillsProjectHint")}</p>
        {visibleProjects.length ? (
          <div className="mori-skills-projects">
            {visibleProjects.map((project) => (
              <div className="mori-skills-project" key={project.projectPath}>
                <div className="mori-skills-bucket-header" title={project.projectPath}>
                  <span className="mori-skills-bucket-title">
                    {projectName(project.projectPath)}
                  </span>
                  <span className="mori-skills-count">{project.skills.length}</span>
                </div>
                {renderGroups(project.skills, false)}
              </div>
            ))}
          </div>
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
    </SettingsSection>
  );
}
