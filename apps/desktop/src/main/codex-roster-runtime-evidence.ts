import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { CodexRosterBootIdentity, CodexLoginLifecycleStore } from "./codex-login-lifecycle-store";

const run = promisify(execFile);
const hash = (value: string) => createHash("sha256").update(value.toLowerCase()).digest("hex");

/** A local, host-matched OS boot is proof that an earlier process cannot still
 * be alive. An app restart or an absent PID is deliberately not this proof. */
export async function readCodexRosterBootIdentity(): Promise<CodexRosterBootIdentity | undefined> {
  try {
    const commandOptions = { encoding: "utf8", timeout: 1_500, maxBuffer: 96 * 1024 } as const;
    if (process.platform === "darwin") {
      const [platform, session] = await Promise.all([
        run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], commandOptions),
        run("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], commandOptions),
      ]);
      const host = /"IOPlatformUUID"\s*=\s*"([0-9a-f-]{36})"/iu.exec(platform.stdout)?.[1];
      const boot = session.stdout.trim();
      if (host && /^[0-9a-f-]{36}$/iu.test(boot)) return { host: hash("mac:" + host), boot: hash(boot) };
    } else if (process.platform === "linux") {
      const [machine, session] = await Promise.all([
        readFile("/etc/machine-id", "utf8"), readFile("/proc/sys/kernel/random/boot_id", "utf8"),
      ]);
      if (/^[0-9a-f]{32}$/iu.test(machine.trim()) && /^[0-9a-f-]{36}$/iu.test(session.trim()))
        return { host: hash("linux:" + machine.trim()), boot: hash(session.trim()) };
    }
  } catch { /* Missing permission or platform support is not proof. */ }
  return undefined;
}

/** The death of a launcher script cannot certify death of a native grandchild. */
export function isDirectCodexNativeExecutable(executable: string): boolean {
  if (!executable.includes("/") && !executable.includes("\\")) return false;
  let fd: number | undefined;
  try {
    fd = openSync(executable, "r");
    const buffer = Buffer.alloc(4);
    if (readSync(fd, buffer, 0, buffer.length, 0) !== buffer.length) return false;
    const word = buffer.readUInt32BE(0);
    if (process.platform === "darwin") return [0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe,
      0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(word);
    if (process.platform === "linux") return word === 0x7f454c46;
    return process.platform === "win32" && buffer.readUInt16BE(0) === 0x4d5a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export class CodexRosterRuntimeEvidence<Client extends object> {
  private readonly runtimeIds = new WeakMap<Client, string>();
  private readonly liveClients = new Map<string, Client>();
  private identity?: CodexRosterBootIdentity;

  constructor(private readonly ledger: CodexLoginLifecycleStore) {}
  recordBoot(identity: CodexRosterBootIdentity): void {
    this.ledger.recordRosterTrackingEpoch(identity);
    this.identity = identity;
  }
  get currentBoot() { return this.identity; }

  begin(threadId: string, workspacePath: string, client: Client, nativeId?: string): (id: string) => void {
    let runtimeId = this.runtimeIds.get(client);
    if (!runtimeId) {
      runtimeId = randomUUID();
      this.runtimeIds.set(client, runtimeId);
      this.liveClients.set(runtimeId, client);
    }
    if (!this.liveClients.has(runtimeId)) throw new Error("Codex SubAgents 的运行实例已关闭。");
    const exactRuntime = runtimeId;
    const slot = this.ledger.beginRosterUse(threadId, workspacePath, exactRuntime, this.identity, nativeId);
    return (id) => {
      this.ledger.bindRosterUse(threadId, exactRuntime, slot, id);
      if (nativeId && nativeId !== id)
        throw new Error("Codex 没有保留原会话身份；未发送消息。");
    };
  }
  getExactClient(runtimeId: string): Client | undefined {
    return this.liveClients.get(runtimeId);
  }
  onProcessExit(client: Client, directNative: boolean): boolean {
    const runtimeId = this.runtimeIds.get(client);
    if (!runtimeId) return false;
    this.liveClients.delete(runtimeId);
    return directNative && this.ledger.releaseRosterRuntime(runtimeId);
  }
}
