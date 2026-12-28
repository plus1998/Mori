import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerSkillsBar } from "../src/renderer/ComposerSkillsBar";
import type { SkillInfo } from "../src/shared/skills";

function projectSkill(name: string, layout: SkillInfo["layout"]): SkillInfo {
  const directory = `/repo/.${layout}/skills/${name}`;
  return {
    name,
    description: `${layout} skill`,
    source: "project",
    directory,
    skillFilePath: `${directory}/SKILL.md`,
    layout,
    sdkReady: layout === "claude",
    baseDir: "/repo",
  };
}

test("Codex-compatible project Skills do not show the Claude link prompt", () => {
  const markup = renderToStaticMarkup(
    createElement(ComposerSkillsBar, {
      availableSkills: [projectSkill("agents-skill", "agents"), projectSkill("codex-skill", "codex")],
      skillsNeedingLink: [],
      referencedSkillNames: new Set<string>(),
    }),
  );

  expect(markup).toContain("Agents Skill");
  expect(markup).toContain("Codex Skill");
  expect(markup).not.toContain(".claude");
  expect(markup).not.toContain("创建链接");
});

test("Claude shows an Agents Skill as needing a link", () => {
  const markup = renderToStaticMarkup(
    createElement(ComposerSkillsBar, {
      availableSkills: [],
      skillsNeedingLink: [projectSkill("agents-skill", "agents")],
      referencedSkillNames: new Set<string>(),
      onLinkAgents: () => undefined,
    }),
  );

  expect(markup).toContain("1 个技能需链至 .claude");
  expect(markup).toContain("创建链接");
});

test("composer groups shared prefixes within each scope and shows partial selection", async () => {
  const { ComposerSkillsCardBody } = await import("../src/renderer/ComposerSkillsControl");
  const skills = [
    projectSkill("mori-local", "agents"),
    ...["mori-release", "mori_browser", "solo"].map(name => ({
      ...projectSkill(name, "agents"), source: "user" as const, settingsKey: name,
    })),
  ];
  const render = (enabledSettings: Record<string, boolean>) => renderToStaticMarkup(
    createElement(ComposerSkillsCardBody, {
      skills, enabledSettings, canEdit: true, onToggleSkills: () => {},
    }),
  );
  const partial = render({ "mori-release": true });
  const [project, user] = partial.split("</section>");
  expect(project).not.toContain("composer-skills-group-header");
  expect(user?.match(/composer-skills-group-header/g)).toHaveLength(2);
  expect(user?.match(/aria-expanded="true"/g)).toHaveLength(2);
  expect(user).toMatch(/<button[^>]*composer-skills-group-disclosure[^>]*>.*?title="mori".*?<\/button><button[^>]*role="switch"/);
  expect(user).toContain('title="mori"');
  expect(user).toContain(">1/2<");
  expect(user).toContain(">0/1<");
  expect(render({ "mori-release": true, mori_browser: true })).toContain(">2/2<");
});
