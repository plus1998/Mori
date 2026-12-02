import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CustomCombobox } from "../src/renderer/components/CustomCombobox";
import { CustomSelect, parseSelectChildren } from "../src/renderer/components/CustomSelect";
import { SettingsSelect } from "../src/renderer/components/SettingsControls";

function walkTsx(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      result.push(...walkTsx(full));
    } else if (entry.endsWith(".tsx")) {
      result.push(full);
    }
  }
  return result;
}

test("parseSelectChildren parses plain options, implicit values, fragments, optgroups, and disabled flags", () => {
  const { options, entries } = parseSelectChildren([
    createElement("option", { key: "a", value: "" }, "Default"),
    createElement("option", { key: "b" }, "1024x1024"),
    createElement(
      Fragment,
      { key: "frag" },
      createElement("option", { value: "interval" }, "Interval"),
      createElement("option", { value: "cron", disabled: true }, "Cron"),
    ),
    createElement(
      "optgroup",
      { key: "g", label: "Mobile" },
      createElement("option", { value: "iphone" }, "iPhone"),
    ),
    createElement(
      "optgroup",
      { key: "g-disabled", label: "Disabled Group", disabled: true },
      createElement("option", { value: "legacy" }, "Legacy"),
    ),
  ]);

  expect(options).toEqual([
    { value: "", label: "Default", disabled: false, groupLabel: undefined },
    { value: "1024x1024", label: "1024x1024", disabled: false, groupLabel: undefined },
    { value: "interval", label: "Interval", disabled: false, groupLabel: undefined },
    { value: "cron", label: "Cron", disabled: true, groupLabel: undefined },
    { value: "iphone", label: "iPhone", disabled: false, groupLabel: "Mobile" },
    { value: "legacy", label: "Legacy", disabled: true, groupLabel: "Disabled Group" },
  ]);
  expect(entries.filter((entry) => entry.kind === "group")).toHaveLength(2);
});

test("CustomSelect renders combobox trigger with selected label and never emits native <select>", () => {
  const markup = renderToStaticMarkup(
    createElement(
      CustomSelect,
      { value: "custom", "aria-label": "Model source" },
      createElement("option", { value: "chatgpt" }, "ChatGPT Account"),
      createElement("option", { value: "custom" }, "Custom Model"),
    ),
  );

  expect(markup).not.toContain("<select");
  expect(markup).toContain('role="combobox"');
  expect(markup).toContain('data-custom-select="true"');
  expect(markup).toContain('data-value="custom"');
  expect(markup).toContain('aria-haspopup="listbox"');
  expect(markup).toContain(">Custom Model<");
});

test("SettingsSelect uses CustomSelect with settings classes and variant attribute", () => {
  const fieldMarkup = renderToStaticMarkup(
    createElement(
      SettingsSelect,
      { value: "high" },
      createElement("option", { value: "low" }, "Low"),
      createElement("option", { value: "high" }, "High"),
    ),
  );
  expect(fieldMarkup).not.toContain("<select");
  expect(fieldMarkup).toContain('data-variant="field"');
  expect(fieldMarkup).toContain("settings-ui-select");
  expect(fieldMarkup).toContain(">High<");

  const inlineMarkup = renderToStaticMarkup(
    createElement(
      SettingsSelect,
      { variant: "inline", value: "api" },
      createElement("option", { value: "api" }, "API"),
      createElement("option", { value: "chatgpt_login" }, "ChatGPT Login"),
    ),
  );
  expect(inlineMarkup).toContain('data-variant="inline"');
  expect(inlineMarkup).toContain(">API<");
});

test("CustomCombobox renders editable combobox without native <datalist>", () => {
  const markup = renderToStaticMarkup(
    createElement(CustomCombobox, {
      value: "gpt-5.4",
      onChange: () => undefined,
      options: [
        { value: "gpt-5.4", label: "GPT-5.4" },
        { value: "gpt-5.4-mini", label: "GPT-5.4 Mini" },
      ],
    }),
  );

  expect(markup).not.toContain("<datalist");
  expect(markup).toContain('role="combobox"');
  expect(markup).toContain('value="gpt-5.4"');
  expect(markup).toContain("custom-combobox-toggle");
});

test("renderer source files do not use native <select> or <datalist> elements", () => {
  const rendererDir = new URL("../src/renderer", import.meta.url).pathname;
  const offending: string[] = [];
  for (const file of walkTsx(rendererDir)) {
    const content = readFileSync(file, "utf8");
    // Strip comments before checking JSX tags
    const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    if (/<select\b/.test(stripped) || /<datalist\b/.test(stripped)) {
      offending.push(file);
    }
  }
  expect(offending).toEqual([]);
});
