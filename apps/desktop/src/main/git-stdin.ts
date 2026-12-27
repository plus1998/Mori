import type { ChildProcess } from "node:child_process";
import { watchChildStdin } from "@eco/runtime/child-stdin";

export function sendGitInput(child: ChildProcess, input: string | undefined, source: string): () => Error | undefined {
  let failure: Error | undefined;
  if (child.stdin) {
    watchChildStdin(child.stdin, source, child.pid, error => {
      failure = error;
      if (child.exitCode === null && child.signalCode === null && !child.killed) child.kill("SIGTERM");
    });
    child.stdin.end(input);
  } else if (input !== undefined) {
    failure = new Error(`${source} stdin unavailable`);
  }
  return () => failure;
}
