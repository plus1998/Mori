import { expect, test } from "bun:test";
import { i18nCatalogs } from "../src/shared/i18n-catalogs";

test("SubAgents settings and account sync use the same name in both locales", () => {
  for (const lang of ["zh-CN", "en-US"] as const) {
    const catalog = i18nCatalogs[lang].translation;
    expect(catalog["settings.subagents"]).toBe("SubAgents");
    expect(catalog["settings.center.syncStatus.domain.agentLibrary"]).toBe("SubAgents");
  }
});
