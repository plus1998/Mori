import { describe, expect, test } from "bun:test";
import { applyUpstreamUserAgent, DEFAULT_UPSTREAM_USER_AGENT } from "../src/upstream/user-agent.js";

describe("applyUpstreamUserAgent", () => {
  test("preserves the client UA even when a host fallback is configured", () => {
    const headers: Record<string, string> = {};
    applyUpstreamUserAgent(headers, new Headers({ "user-agent": "codex/1" }), "Mori/9.0.0");
    expect(headers["user-agent"]).toBe("codex/1");
  });

  test("uses a trimmed host fallback when the client UA is blank", () => {
    const headers: Record<string, string> = {};
    applyUpstreamUserAgent(headers, new Headers({ "user-agent": "  " }), "  Mori/9.0.0  ");
    expect(headers["user-agent"]).toBe("Mori/9.0.0");
  });

  test("defaults to the bare Mori UA when the client and host supply none", () => {
    const headers: Record<string, string> = {};
    applyUpstreamUserAgent(headers, new Headers(), "  ");
    expect(headers["user-agent"]).toBe(DEFAULT_UPSTREAM_USER_AGENT);
  });
});
