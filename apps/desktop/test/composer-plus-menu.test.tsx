import { expect, test } from "bun:test";
import { createElement } from "react";
import { ComposerPlusMenuPanel } from "../src/renderer/ComposerPlusMenu";
import { renderLocalized } from "./i18n-test";

test("plus menu includes runtime configuration for Eco cores", () => {
  const markup = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "agent",
      canEditMode: true,
      canOpenRoute: true,
      showRoute: true,
      onSelectMode: () => undefined,
      onPickImage: () => undefined,
      onOpenRoute: () => undefined,
      onAddScheduledMessage: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("配置");
  expect(markup).toContain("图片");
  expect(markup).toContain("定时消息");
});

test("plus menu can hide the runtime configuration row", () => {
  const markup = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "agent",
      canEditMode: true,
      canOpenRoute: true,
      showRoute: false,
      onSelectMode: () => undefined,
      onPickImage: () => undefined,
      onOpenRoute: () => undefined,
    }),
    "zh-CN",
  );

  expect(markup).toContain("图片");
  expect(markup).not.toContain("配置");
  expect(markup).not.toContain("定时消息");
});

test("an unstarted conversation offers scheduling its first message", () => {
  const markup = renderLocalized(createElement(ComposerPlusMenuPanel, {
    sessionMode: "agent", canEditMode: true, canOpenRoute: true,
    newConversation: true, onSelectMode: () => {}, onPickImage: () => {},
    onOpenRoute: () => {}, onAddScheduledMessage: () => {},
  }), "zh-CN");
  expect(markup).toContain("定时消息");
  expect(markup).toContain("让第一条消息在指定时间发送");
});

test("plus menu hides Ask mode when showAskMode is false (Antigravity)", () => {
  const markup = renderLocalized(
    createElement(ComposerPlusMenuPanel, {
      sessionMode: "plan",
      canEditMode: true,
      showAskMode: false,
      canOpenRoute: true,
      onSelectMode: () => undefined,
      onPickImage: () => undefined,
      onOpenRoute: () => undefined,
    }),
    "zh-CN",
  );
  expect(markup).toContain("Plan");
  expect(markup).not.toContain("Ask");
});

test("existing Antigravity conversations expose SubAgents, not the API runtime configuration", () => {
  for (const language of ["zh-CN", "en-US"] as const) {
    const base = {
      sessionMode: "agent" as const, canEditMode: true, canOpenRoute: false, showRoute: false,
      onSelectMode: () => {}, onPickImage: () => {}, onOpenRoute: () => {},
    };
    const markup = renderLocalized(createElement(ComposerPlusMenuPanel, {
      ...base, onOpenSubagents: () => {},
    }), language);
    expect(markup).toContain("SubAgents");
    expect(markup).not.toContain("运行配置");
    expect(markup).not.toContain("Runtime config");
    expect(renderLocalized(createElement(ComposerPlusMenuPanel, base), language)).not.toContain("SubAgents");
  }
});

test("SubAgents is a sibling of runtime configuration under Configuration", () => {
  for (const language of ["zh-CN", "en-US"] as const) {
    const markup = renderLocalized(createElement(ComposerPlusMenuPanel, {
      sessionMode: "agent", canEditMode: true, canOpenRoute: true,
      onSelectMode: () => {}, onPickImage: () => {}, onOpenRoute: () => {}, onOpenSubagents: () => {},
      focusSubagents: true,
    }), language);
    expect(markup).toMatch(language === "zh-CN"
      ? /class="composer-plus-menu-section"[^>]*>配置<.*运行配置.*data-panel-autofocus="true".*SubAgents/
      : /class="composer-plus-menu-section"[^>]*>Configuration<.*Runtime config.*data-panel-autofocus="true".*SubAgents/);
    const hint = language === "zh-CN" ? "查看角色与可用设置" : "View roles and available settings";
    expect(markup).toMatch(new RegExp(
      `aria-label="SubAgents" aria-describedby="([^"]+)"[^>]*>.*<span id="\\1" class="composer-plus-menu-item-description">${hint}</span>`,
    ));
  }
});
