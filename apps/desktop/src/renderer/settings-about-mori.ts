import { Info } from "lucide-react";
import type { I18nKey } from "../shared/i18n-catalogs";

export const ABOUT_MORI_ANCHORS = {
  capabilities: "about-mori-capabilities",
  architecture: "about-mori-architecture",
  acp: "about-mori-acp",
} as const;

export type AboutMoriChapter = keyof typeof ABOUT_MORI_ANCHORS;
export interface AboutMoriLocation {
  chapter: AboutMoriChapter;
  expandGateway?: boolean;
}

export function aboutMoriNavSection(t: (key: I18nKey) => string) {
  return {
    id: "aboutMori" as const,
    label: t("settings.aboutMori"),
    icon: Info,
    keywords: [
      // Preserve discovery through the old section's group label.
      t("settings.group.general"),
      "about mori",
      "关于mori",
      "关于 Mori",
      "能力",
      "capabilities",
      "architecture",
      "架构",
      "gateway",
      "网关",
      "gateway architecture",
      "网关架构",
      "ACP",
      "ACP 原理",
      "Agent Client Protocol",
      "Harness",
      "stdio",
      "JSON-RPC",
    ],
  };
}

export function aboutMoriLocationForSearch(query: string): AboutMoriLocation | undefined {
  const value = query.trim().toLowerCase();
  if (/acp|agent client protocol|harness|stdio|json-rpc/.test(value)) return { chapter: "acp" };
  if (/gateway|网关/.test(value)) return { chapter: "architecture", expandGateway: true };
  if (/架构|architecture/.test(value)) return { chapter: "architecture" };
  if (/能力|capabilit/.test(value)) return { chapter: "capabilities" };
  return undefined;
}

export function aboutMoriLocationForHash(hash: string): AboutMoriLocation | undefined {
  const anchor = hash.replace(/^#/, "");
  if (/^gateway-(?:tab|tabpanel)-(?:architecture|headers)$/.test(anchor)) {
    return { chapter: "architecture", expandGateway: true };
  }
  for (const chapter of Object.keys(ABOUT_MORI_ANCHORS) as AboutMoriChapter[]) {
    if (ABOUT_MORI_ANCHORS[chapter] === anchor) return { chapter };
  }
  return undefined;
}

/** Retired global-proxy links lead to the per-provider settings, never a form submission. */
export function isRetiredGatewayProxyHash(hash: string): boolean {
  return /^#gateway-(?:tab|tabpanel)-proxy$/.test(hash);
}
