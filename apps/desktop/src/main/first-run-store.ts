import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { FIRST_RUN_CHANNELS, isFirstRunKind, isFirstRunOutcome, type FirstRunKind, type FirstRunOutcome, type FirstRunState } from "../shared/first-run";

export const FIRST_RUN_STATE_FILE = "first-run-state.json";

/** Only stable app-owned persistence markers. Chromium may create its own folders before ready. */
const PRIOR_INSTALLATION_MARKERS = [
  "eco-coding.sqlite", "eco-coding.sqlite-wal", "eco-coding.sqlite-shm", "window-state.json", "keyboard-shortcuts.json",
  "mori-assistants.json", "mori-assistant.json", "mori-personal.sqlite", "mori-personal.sqlite-wal",
  "mori-operator.sqlite", "mori-operator.sqlite-wal", "operator-knowledge", "mori-wechat.json", "assistants",
] as const;

interface FirstRunFile extends FirstRunState {
  version: 1;
  installation: "fresh" | "existing";
}

const existing = (): FirstRunFile => ({ version: 1, installation: "existing", software: "existing", assistant: "existing" });
const fresh = (): FirstRunFile => ({ version: 1, installation: "fresh", software: "pending", assistant: "pending" });

/** Permission errors and symlinks also constitute prior/unknown evidence; fail closed. */
function presentOrUncertain(file: string): boolean {
  try { fs.lstatSync(file); return true; }
  catch (cause) { return (cause as NodeJS.ErrnoException).code !== "ENOENT"; }
}

function validFile(value: unknown): value is FirstRunFile {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Partial<FirstRunFile>;
  if (row.version !== 1) return false;
  if (row.installation === "existing") return row.software === "existing" && row.assistant === "existing";
  if (row.installation !== "fresh") return false;
  const valid = (status: unknown) => status === "pending" || isFirstRunOutcome(status);
  return valid(row.software) && valid(row.assistant);
}

function writeAtomic(file: string, row: FirstRunFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  let handle: number | undefined;
  try {
    handle = fs.openSync(temporary, "wx", 0o600);
    fs.writeFileSync(handle, JSON.stringify(row, null, 2) + "\n", "utf8");
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = undefined;
    fs.renameSync(temporary, file);
  } catch (cause) {
    if (handle !== undefined) fs.closeSync(handle);
    try { fs.unlinkSync(temporary); } catch { /* preserve the canonical marker */ }
    throw cause;
  }
}

/** Open once under the desktop singleton lock, before creation of any normal stores. */
export class FirstRunStore {
  readonly filePath: string;
  private row: FirstRunFile;
  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, FIRST_RUN_STATE_FILE);
    if (presentOrUncertain(this.filePath)) {
      // A corrupt/unreadable/newer marker is never an invitation to relaunch onboarding.
      // Preserve it verbatim and retain the normal desktop entry.
      this.row = existing();
      try {
        const metadata = fs.lstatSync(this.filePath);
        if (metadata.isFile()) {
          const saved: unknown = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
          if (validFile(saved)) this.row = saved;
        }
      } catch { /* conservative existing state */ }
      return;
    }
    const prior = PRIOR_INSTALLATION_MARKERS.some(name => presentOrUncertain(path.join(dataDir, name)));
    this.row = prior ? existing() : fresh();
    try { writeAtomic(this.filePath, this.row); }
    catch { this.row = existing(); } // Failed persistence must not repeatedly pop a first-run flow.
  }
  /** Used only when creating an absent personal profile, not as a migration/rename. */
  get initialPersonalName(): "Bud" | undefined {
    return this.row.installation === "fresh" ? "Bud" : undefined;
  }
  get(): FirstRunState {
    return { software: this.row.software, assistant: this.row.assistant };
  }
  finish(kind: FirstRunKind, outcome: FirstRunOutcome): FirstRunState {
    if (!isFirstRunKind(kind) || !isFirstRunOutcome(outcome)) throw Error("Invalid first-run transition.");
    if (this.row[kind] !== "pending") return this.get();
    const next: FirstRunFile = { ...this.row, [kind]: outcome };
    writeAtomic(this.filePath, next); // Do not claim completion if the actual durable write failed.
    this.row = next;
    return this.get();
  }
}

/** Local-only routes; the desktop supplies its actual owner/top-frame predicate. */
export function registerFirstRunHandlers(
  register: (channel: string, handler: (event: unknown, ...args: unknown[]) => FirstRunState) => void,
  getStore: () => FirstRunStore | undefined,
  isOwnerMainFrame: (event: unknown) => boolean,
): void {
  const requireOwner = (event: unknown) => {
    if (!isOwnerMainFrame(event)) throw Error("The first-run guide is available only in the main desktop window.");
    const store = getStore();
    if (!store) throw Error("The first-run state is not ready.");
    return store;
  };
  register(FIRST_RUN_CHANNELS.get, event => requireOwner(event).get());
  register(FIRST_RUN_CHANNELS.finish, (event, kind, outcome) => {
    const store = requireOwner(event);
    if (!isFirstRunKind(kind) || !isFirstRunOutcome(outcome)) throw Error("Invalid first-run transition.");
    return store.finish(kind, outcome);
  });
}
