import type { ComposerReference } from "../shared/composer-references";

type IconNode = readonly ["path" | "rect" | "circle", Readonly<Record<string, string>>];
const ICONS = {
  project: [["path", { d: "M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }]],
  todo: [["rect", { x: "4", y: "3", width: "16", height: "18", rx: "2" }], ["path", { d: "m8 12 3 3 5-6" }]],
  plan: [["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h6" }]],
  ssh: [["path", { d: "m4 6 6 6-6 6M12 18h8" }]],
  web: [
    ["circle", { cx: "12", cy: "12", r: "9" }],
    ["path", { d: "M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18" }],
  ],
  web_selection: [
    ["path", { d: "M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3M8 8h8v8H8z" }],
  ],
  conversation: [["path", { d: "M21 15a3 3 0 0 1-3 3H8l-5 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z" }]],
  subagent: [
    [
      "path",
      { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" },
    ],
    ["circle", { cx: "9", cy: "7", r: "4" }],
  ],
  mcp: [
    ["rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" }],
    ["rect", { x: "14", y: "3", width: "7", height: "7", rx: "1.5" }],
    ["rect", { x: "3", y: "14", width: "7", height: "7", rx: "1.5" }],
    ["path", { d: "M14 17.5h7M17.5 14v7" }],
  ],
  imageGeneration: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "3" }],
    ["circle", { cx: "8.5", cy: "8.5", r: "1.5" }],
    ["path", { d: "m21 15-5-5L5 21" }],
  ],
  asr: [["path", { d: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3" }]],
  videoGeneration: [["path", { d: "M3 5h12v14H3z M15 10l6-4v12l-6-4z" }]],
  tts: [["path", { d: "M2 10v4M6 6v12M10 3v18M14 8v8M18 5v14M22 10v4" }]],
  computerUse: [
    ["rect", { x: "2", y: "3", width: "20", height: "14", rx: "2" }],
    ["path", { d: "M8 21h8M12 17v4" }],
  ],
} as const satisfies Record<string, readonly IconNode[]>;

/** Shared SVG geometry keeps editor DOM chips and React menus visually identical. */
export function composerReferenceIconNodes(reference: ComposerReference): readonly IconNode[] {
  if (reference.kind === "multi_agents") return ICONS.subagent;
  if (reference.kind !== "integration") return ICONS[reference.kind];
  if (reference.id === "browser") return ICONS.web;
  if (reference.id === "imageGeneration") return ICONS.imageGeneration;
  if (reference.id === "videoGeneration") return ICONS.videoGeneration;
  if (reference.id === "tts") return ICONS.tts;
  if (reference.id === "computerUse") return ICONS.computerUse;
  return ICONS.mcp;
}

export function composerReferenceTitle(reference: ComposerReference): string {
  return reference.detail ? `${reference.label} · ${reference.detail}` : reference.label;
}
