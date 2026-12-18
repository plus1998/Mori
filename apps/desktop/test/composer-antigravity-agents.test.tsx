import { expect, test } from "bun:test";
import { createElement, createRef } from "react";
import { ComposerAntigravityAgents } from "../src/renderer/ComposerAntigravityAgents";
import { renderLocalized } from "./i18n-test";

test("draft SubAgents is a single localized composer trigger and does not expose hidden role settings", () => {
  for (const language of ["zh-CN", "en-US"] as const) {
    const hiddenRole = "NOT SHOWN UNTIL OPEN";
    const base = {
      open: false, plusTriggerRef: createRef<HTMLButtonElement>(), dockAnchorRef: createRef<HTMLDivElement>(), onOpenChange: () => {},
      onRefresh: () => {},
      roster: { agents: [], builtins: [], moriRoles: [{ id: "fixture", name: hiddenRole }] },
    };
    const draft = renderLocalized(createElement(ComposerAntigravityAgents, { ...base, showTrigger: true }), language);
    expect(draft).toContain('aria-label="SubAgents"');
    expect(draft).toContain('aria-expanded="false"');
    expect(draft).not.toContain(hiddenRole);
    expect(renderLocalized(createElement(ComposerAntigravityAgents, { ...base, showTrigger: false }), language)).toBe("");
  }
});
