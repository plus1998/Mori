import type { CodexBrowserLoginResult } from "./codex-browser-login";

export type CodexOAuthLoginResultEvent = CodexBrowserLoginResult & {
  accountId: string;
  loginId: string;
};

/** Bind completion to the original physical authorization attempt. A late
 * cancellation or failure for the same account must never take the identity of
 * a later retry. Native browser, external-link and Cloak paths share this. */
export function bindCodexOAuthLoginResult(
  accountId: string,
  loginId: string,
  send: (event: CodexOAuthLoginResultEvent) => void,
): (result: CodexBrowserLoginResult) => void {
  return result => send({ ...result, accountId, loginId });
}
