import { expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prepareAntigravitySessionHome } from "../src/main/antigravity-session-skills";
import { listAntigravitySkills, listDiscoveredSkills } from "../src/main/skills-discovery";

test("AGY sessions share storage, isolate approved global skills, and never modify project skills", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "agy-session-test-"));
  try {
    const account = path.join(root, "account");
    const project = path.join(root, "project");
    const write = async (base: string, name: string) => {
      const dir = path.join(root, base, name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: Test\n---\n`);
      return dir;
    };
    for (const rel of ["agents", "config/agents"]) {
      await fs.mkdir(path.join(account, rel), { recursive: true });
    }
    const a = await write(".agents/skills", "a");
    const b = await write(".gemini/config/skills", "b");
    await write(".agents/skills", "b");
    const local = await write("project/.agents/skills", "local");
    const { userSkills } = await listDiscoveredSkills(project, { homedir: root });
    const catalog = await listAntigravitySkills(userSkills, root);
    expect(catalog.map(s => s.directory).sort()).toEqual([a, b].sort());
    const prepare = (threadId: string, keys: string[]) =>
      prepareAntigravitySessionHome(account, { threadId, keys }, root);
    const key = (dir: string) => `agy:${path.join(dir, "SKILL.md")}`;
    const [one, two] = await Promise.all([prepare("../one", [key(a)]), prepare("two", [key(b)])]);
    const skills = (home: string) => path.join(home, "config", "skills");
    expect(path.relative(one, path.join(account, "antigravity-cli"))).toBe(path.join("..", "..", "antigravity-cli"));
    expect(await fs.realpath(path.join(skills(one), "skill-0"))).toBe(await fs.realpath(a));
    expect(await prepare("../one", [])).toBe(one);
    for (const rel of ["agents", "config/agents"]) {
      expect(await fs.realpath(path.join(one, rel))).toBe(await fs.realpath(path.join(account, rel)));
    }
    expect(await fs.readdir(skills(one))).toEqual([]);
    expect(await fs.realpath(path.join(skills(two), "skill-0"))).toBe(await fs.realpath(b));
    expect(await fs.readdir(a)).toEqual(["SKILL.md"]);
    await expect(prepare("two", [key(local)])).rejects.toThrow("不可用");
    expect(await fs.readdir(local)).toEqual(["SKILL.md"]);
    await write("account/antigravity-cli/skills", "shared");
    await expect(prepare("two", [])).rejects.toThrow("共享目录");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
