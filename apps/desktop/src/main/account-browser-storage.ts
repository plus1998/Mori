import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

type ProfileState = { active: string | null; retired: string[] };

const profileKey = (accountId: string) => createHash("sha256").update(accountId).digest("hex");
const isGeneration = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/u.test(value);

export class AccountBrowserStorage {
  private readonly root: string;

  constructor(private readonly userData: string, private readonly sessionData: string) {
    this.root = path.join(userData, "account-browser-profiles");
  }

  private stateFile(key: string): string {
    return path.join(this.root, `${key}.json`);
  }

  private async read(key: string): Promise<ProfileState> {
    const contents = await fs.readFile(this.stateFile(key), "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (contents === undefined) return { active: null, retired: [] };
    const state = JSON.parse(contents) as ProfileState;
    if (!state || !(state.active === null || isGeneration(state.active)) || !Array.isArray(state.retired)
      || state.retired.some(directory => typeof directory !== "string")) {
      throw new Error("Invalid account browser storage state.");
    }
    return state;
  }

  private async write(key: string, state: ProfileState): Promise<void> {
    const file = this.stateFile(key);
    const temporary = `${file}.tmp`;
    await fs.mkdir(this.root, { recursive: true });
    await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
    await fs.rename(temporary, file);
  }

  async activePath(accountId: string): Promise<string | undefined> {
    const key = profileKey(accountId);
    const { active } = await this.read(key);
    return active ? path.join(this.root, key, active) : undefined;
  }

  async replace(accountId: string, previousPath: string | null): Promise<string> {
    const key = profileKey(accountId);
    const state = await this.read(key);
    const active = randomUUID();
    const directory = path.join(this.root, key, active);
    if (previousPath) state.retired.push(previousPath);
    await this.write(key, { active, retired: state.retired });
    return directory;
  }

  async remove(accountId: string, previousPath: string | null): Promise<void> {
    const key = profileKey(accountId);
    const state = await this.read(key);
    if (state.active) {
      if (previousPath) state.retired.push(previousPath);
      await this.write(key, { active: null, retired: state.retired });
    }
  }

  /** Electron keeps persistent sessions alive until exit. Remove retired files before opening any account session. */
  async cleanRetiredProfiles(reportError: (error: unknown) => void): Promise<void> {
    const files = await fs.readdir(this.root).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const file of files) {
      if (!/^[0-9a-f]{64}\.json$/u.test(file)) continue;
      const key = file.slice(0, -5);
      try {
        const state = await this.read(key);
        const retired: string[] = [];
        for (const directory of state.retired) {
          try {
            const parent = path.dirname(directory);
            const activePath = state.active && path.join(this.root, key, state.active);
            const inProfileRoot = parent === path.join(this.root, key) && isGeneration(path.basename(directory));
            const inLegacyPartitions = parent === path.join(this.sessionData, "Partitions")
              && /^(?:mori-(?:claude-|gemini-web-)|(?:cursor|grok)-(?:oauth-|web))/u.test(path.basename(directory));
            const inLegacyCodex = path.basename(directory) === "browser"
              && path.dirname(parent) === path.join(this.userData, "codex-accounts");
            if (path.resolve(directory) !== directory || directory === activePath
              || !(inProfileRoot || inLegacyPartitions || inLegacyCodex)) {
              throw new Error("Invalid retired account browser path.");
            }
            await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          } catch (error) {
            retired.push(directory);
            reportError(error);
          }
        }
        if (state.active === null && retired.length === 0) {
          await fs.rmdir(path.join(this.root, key)).catch(error => {
            if (error.code !== "ENOENT") throw error;
          });
          await fs.unlink(this.stateFile(key));
        }
        else if (retired.length !== state.retired.length) await this.write(key, { active: state.active, retired });
      } catch (error) {
        reportError(error);
      }
    }
  }
}
