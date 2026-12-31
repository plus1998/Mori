import { expect, test } from "bun:test";
import { bindCodexOAuthLoginResult, type CodexOAuthLoginResultEvent } from "../src/main/codex-oauth-login-result";

test("every native OAuth result retains its original account and exact attempt across a retry", () => {
  const actual: CodexOAuthLoginResultEvent[] = [];
  const old = bindCodexOAuthLoginResult("account-a", "first-attempt", event => actual.push(event));
  const retry = bindCodexOAuthLoginResult("account-a", "second-attempt", event => actual.push(event));
  const other = bindCodexOAuthLoginResult("account-b", "third-attempt", event => actual.push(event));
  retry({ success: true, message: "authorized" });
  old({ success: false, message: "cancelled" }); // native window closes after retry has started
  other({ success: false, message: "authorization failed" });
  expect(actual).toEqual([
    { accountId: "account-a", loginId: "second-attempt", success: true, message: "authorized" },
    { accountId: "account-a", loginId: "first-attempt", success: false, message: "cancelled" },
    { accountId: "account-b", loginId: "third-attempt", success: false, message: "authorization failed" },
  ]);
  expect(actual.filter(event => event.accountId === "account-a" && event.loginId === "second-attempt"))
    .toEqual([actual[0]]);
});
