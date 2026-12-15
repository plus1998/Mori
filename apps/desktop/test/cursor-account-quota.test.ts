import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildEphemeralGrokAuthJson,
  parseCursorUsageSummary,
  parseGrokCliUsageJson,
  queryGrokCliAccountQuota,
} from "../src/main/cursor-account-quota";

describe("Cursor account quota", () => {
  const billingCycleEnd = "2026-12-16T15:49:23.441Z";

  test("uses reported percentages for a free account without treating a zero API limit as available", () => {
    const result = parseCursorUsageSummary(JSON.stringify({
      billingCycleEnd,
      membershipType: "free",
      individualUsage: {
        plan: { limit: 0, remaining: 0, totalPercentUsed: 52, autoPercentUsed: 100, apiPercentUsed: 0 },
      },
    }));
    expect(result).toEqual({
      ok: true,
      quota: {
        planType: "free",
        fetchedAt: expect.any(Number),
        resetAt: Date.parse(billingCycleEnd),
        buckets: [{ kind: "total", usedPercent: 52 }, { kind: "auto", usedPercent: 100 }],
      },
    });
  });

  test("keeps zero usage for a paid account and omits unreported buckets", () => {
    const result = parseCursorUsageSummary(JSON.stringify({
      membershipType: "pro",
      individualUsage: { plan: { autoPercentUsed: 4.5, apiPercentUsed: 0 } },
    }));
    expect(result).toEqual({
      ok: true,
      quota: {
        planType: "pro",
        fetchedAt: expect.any(Number),
        buckets: [{ kind: "auto", usedPercent: 4.5 }, { kind: "api", usedPercent: 0 }],
      },
    });
  });

  test("reports missing quota and invalid responses explicitly", () => {
    expect(parseCursorUsageSummary('{"membershipType":"enterprise","teamUsage":{}}'))
      .toEqual({ ok: false, code: "quotaUnavailable" });
    expect(parseCursorUsageSummary('<html>Sign in</html>'))
      .toEqual({ ok: false, code: "quotaInvalidResponse" });
    expect(parseCursorUsageSummary('{"membershipType":"pro","individualUsage":{"plan":{"totalPercentUsed":-1}}}'))
      .toEqual({ ok: false, code: "quotaInvalidResponse" });
  });
});

describe("Grok CLI usage --json quota", () => {
  const resetsAt = "2026-12-16T15:49:23Z";

  test("parses Free plan ok response from grok usage --json", () => {
    const result = parseGrokCliUsageJson(
      JSON.stringify({
        status: "ok",
        plan: "Free",
        period: null,
        usedPercent: 52.0,
        resetsAt,
        payAsYouGo: { mode: "disabled" },
        partialFailure: null,
      }),
      1_700_000_000_000,
    );
    expect(result).toEqual({
      ok: true,
      quota: {
        planType: "Free",
        fetchedAt: 1_700_000_000_000,
        resetAt: Date.parse(resetsAt),
        buckets: [{ kind: "total", usedPercent: 52 }],
      },
    });
  });

  test("parses Pro plan without resetsAt and defaults empty plan name to Grok", () => {
    const result = parseGrokCliUsageJson(
      JSON.stringify({
        status: "ok",
        plan: "",
        period: "monthly",
        usedPercent: 0,
        resetsAt: null,
      }),
      1_700_000_000_000,
    );
    expect(result).toEqual({
      ok: true,
      quota: {
        planType: "Grok",
        fetchedAt: 1_700_000_000_000,
        buckets: [{ kind: "total", usedPercent: 0 }],
      },
    });
  });

  test("maps non-quota CLI statuses to quotaUnavailable and malformed payloads to quotaInvalidResponse", () => {
    for (const status of ["apiKey", "modelEndpoint", "managedByTeam", "selfMetered", "noBillingData"]) {
      expect(parseGrokCliUsageJson(JSON.stringify({ status }))).toEqual({ ok: false, code: "quotaUnavailable" });
    }
    expect(parseGrokCliUsageJson(JSON.stringify({ status: "ok", usedPercent: null }))).toEqual({
      ok: false,
      code: "quotaUnavailable",
    });
    expect(parseGrokCliUsageJson(JSON.stringify({ status: "unexpected" }))).toEqual({
      ok: false,
      code: "quotaInvalidResponse",
    });
    expect(parseGrokCliUsageJson("not json")).toEqual({
      ok: false,
      code: "quotaInvalidResponse",
    });
  });

  test("builds grok 2.0.21 cursor::session ephemeral auth.json with JWT sub and ISO expiry", () => {
    const expiresAt = Date.parse("2027-02-13T08:48:14.000Z");
    const accessToken = `hdr.${Buffer.from(JSON.stringify({
      sub: "auth0|user_12345",
      exp: Math.floor(expiresAt / 1000),
    })).toString("base64url")}.sig`;
    const now = Date.parse("2026-12-15T08:48:15.000Z");

    const auth = buildEphemeralGrokAuthJson(
      { accessToken, refreshToken: "refresh-token-value" },
      expiresAt,
      now,
    );

    expect(auth).toEqual({
      "cursor::session": {
        key: accessToken,
        auth_mode: "oidc",
        create_time: "2026-12-15T08:48:15.000Z",
        user_id: "auth0|user_12345",
        email: null,
        coding_data_retention_opt_out: true,
        refresh_token: "refresh-token-value",
        expires_at: "2027-02-13T08:48:14.000Z",
        oidc_issuer: "https://cursor.com",
        api_origin: "https://api2.cursor.sh",
      },
    });
  });

  const tempDirs: string[] = [];
  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  if (process.platform !== "win32") {
    test("runs grok usage --json inside an isolated ephemeral GROK_HOME and cleans it up", async () => {
      const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-quota-test-"));
      tempDirs.push(fixtureDir);
      const fakeHostGrok = path.join(fixtureDir, "host-grok");
      await fs.mkdir(path.join(fakeHostGrok, "runtime"), { recursive: true });
      const capturedPath = path.join(fixtureDir, "captured.json");
      const fakeCli = path.join(fixtureDir, "fake-grok.sh");
      await fs.writeFile(
        fakeCli,
        `#!/bin/sh
cat <<EOF > "${capturedPath}"
{
  "args": "$*",
  "grokHome": "$GROK_HOME",
  "sharedDaemon": "$GROK_SHARED_DAEMON",
  "credStore": "$AGENT_CLI_CREDENTIAL_STORE",
  "hasRuntime": "$(test -L "$GROK_HOME/runtime" && echo yes || echo no)",
  "hasAuth": "$(test -f "$GROK_HOME/auth.json" && echo yes || echo no)",
  "hasSignInPage": "$(test -f "$GROK_HOME/sign-in-page.json" && echo yes || echo no)",
  "strippedAuthToken": "\${CURSOR_AUTH_TOKEN:-}",
  "strippedApiKey": "\${CURSOR_API_KEY:-}"
}
EOF
printf '{"status":"ok","plan":"Free","period":null,"usedPercent":52.0,"resetsAt":"2026-12-16T15:49:23Z","payAsYouGo":{"mode":"disabled"},"partialFailure":null}\n'
`,
        { mode: 0o755 },
      );

      const expiresAt = Date.parse("2027-02-13T08:48:14.000Z");
      const accessToken = `hdr.${Buffer.from(JSON.stringify({ sub: "auth0|user_1", exp: Math.floor(expiresAt / 1000) })).toString("base64url")}.sig`;
      const result = await queryGrokCliAccountQuota({
        tokens: { accessToken, refreshToken: "ref-1" },
        expiresAt,
        proxyEnv: { CURSOR_AUTH_TOKEN: "should-be-stripped", CURSOR_API_KEY: "should-be-stripped" },
        executable: fakeCli,
        hostGrokHome: fakeHostGrok,
      });

      expect(result).toEqual({
        ok: true,
        quota: {
          planType: "Free",
          fetchedAt: expect.any(Number),
          resetAt: Date.parse("2026-12-16T15:49:23Z"),
          buckets: [{ kind: "total", usedPercent: 52 }],
        },
      });

      const captured = JSON.parse(await fs.readFile(capturedPath, "utf8")) as Record<string, string>;
      expect(captured.args).toBe("usage --json");
      expect(captured.sharedDaemon).toBe("0");
      expect(captured.credStore).toBe("file");
      expect(captured.hasRuntime).toBe("yes");
      expect(captured.hasAuth).toBe("yes");
      expect(captured.hasSignInPage).toBe("yes");
      expect(captured.strippedAuthToken).toBe("");
      expect(captured.strippedApiKey).toBe("");
      // Ephemeral GROK_HOME must be removed after completion, while host runtime stays intact.
      expect(await fs.stat(captured.grokHome).then(() => true).catch(() => false)).toBe(false);
      expect(await fs.stat(path.join(fakeHostGrok, "runtime")).then(() => true).catch(() => false)).toBe(true);
    });

    test("maps CLI Not signed in stderr to quotaLoginRequired", async () => {
      const fixtureDir = await fs.mkdtemp(path.join(os.tmpdir(), "mori-grok-quota-unauth-"));
      tempDirs.push(fixtureDir);
      const fakeCli = path.join(fixtureDir, "fake-grok-unauth.sh");
      await fs.writeFile(
        fakeCli,
        `#!/bin/sh
echo "Error: Not signed in. Run grok login." >&2
exit 1
`,
        { mode: 0o755 },
      );

      const result = await queryGrokCliAccountQuota({
        tokens: { accessToken: "tok", refreshToken: "ref" },
        expiresAt: Date.now() + 60_000,
        executable: fakeCli,
        hostGrokHome: path.join(fixtureDir, "missing-host"),
      });
      expect(result).toEqual({ ok: false, code: "quotaLoginRequired" });
    });
  }
});
