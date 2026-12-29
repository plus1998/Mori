import { BookOpen, Brain, FolderGit2, Globe, KeyRound, MessageCircle, ScrollText, Send, Settings, ShieldCheck, Sparkles, Users } from "lucide-react";

const groups = [
  {
    title: "身份与能力",
    entries: [
      { id: "instructions", label: "角色与指令", icon: ScrollText },
      { id: "skills", label: "Skills", icon: Sparkles },
      { id: "mcp", label: "MCP", icon: Settings },
      { id: "browser", label: "内置浏览器", icon: Globe },
    ],
  },
  {
    title: "资料与记忆",
    entries: [
      { id: "vault", label: "密码箱", icon: KeyRound },
      { id: "knowledge", label: "知识库", icon: BookOpen },
      { id: "memory", label: "记忆库", icon: Brain },
    ],
  },
  {
    title: "通道与权限",
    entries: [
      { id: "feishu", label: "飞书", icon: Send },
      { id: "wechat", label: "微信", icon: MessageCircle, personalOnly: true },
      { id: "policy", label: "收件与权限", icon: ShieldCheck },
      { id: "projects", label: "项目权限", icon: FolderGit2 },
      { id: "members", label: "成员与权限", icon: Users },
    ],
  },
] as const;

type Customization = (typeof groups)[number]["entries"][number];
export type MoriCustomizationTab = Customization["id"];

const customizations: readonly Customization[] = groups.flatMap((group) => [...group.entries]);
export function isMoriCustomizationTab(value: string | undefined): value is MoriCustomizationTab {
  return customizations.some((entry) => entry.id === value);
}
export function customizationTitle(tab: MoriCustomizationTab): string {
  return customizations.find((entry) => entry.id === tab)!.label;
}
export function assistantCustomizationGroups(isPersonal: boolean) {
  return groups.map((group) => ({
    title: group.title,
    entries: group.entries.filter((entry) => isPersonal || !("personalOnly" in entry)),
  }));
}
