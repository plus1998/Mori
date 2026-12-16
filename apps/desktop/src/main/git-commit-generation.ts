import type { GitCommitMessageFailureCode, GitGenerateCommitMessageReply, GitGenerateCommitMessageResult } from "../shared/ipc";

export class GitCommitMessageError extends Error {
  constructor(readonly code: GitCommitMessageFailureCode, message: string = code, readonly httpStatus?: number) {
    super(message);
    this.name = "GitCommitMessageError";
  }
}

export async function asGitCommitMessageReply(
  run: () => Promise<GitGenerateCommitMessageResult>,
): Promise<GitGenerateCommitMessageReply> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof GitCommitMessageError)) return { ok: false, code: "request_failed" };
    const status = error.httpStatus;
    return {
      ok: false, code: error.code,
      ...(error.code === "request_failed" && status !== undefined && Number.isInteger(status) && status >= 400 && status < 600
        ? { httpStatus: status } : {}),
    };
  }
}

export class GitCommitGenerationRegistry {
  private readonly owners = new Map<number, Map<string, AbortController>>();

  start(owner: number, requestId: string) {
    const requests = this.owners.get(owner) ?? new Map<string, AbortController>();
    if (requests.has(requestId)) return undefined;
    this.owners.set(owner, requests);
    const controller = new AbortController();
    requests.set(requestId, controller);
    const finish = () => {
      if (requests.get(requestId) !== controller) return;
      requests.delete(requestId);
      if (!requests.size) this.owners.delete(owner);
    };
    const cancel = () => {
      if (requests.get(requestId) !== controller || controller.signal.aborted) return false;
      controller.abort();
      return true;
    };
    return { signal: controller.signal, cancel, finish };
  }

  cancel(owner: number, requestId: string): boolean {
    const controller = this.owners.get(owner)?.get(requestId);
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }
}

export function isGitCommitRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,96}$/u.test(value);
}
