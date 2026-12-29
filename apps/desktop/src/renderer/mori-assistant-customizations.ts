import { BookOpen, Brain, Compass, FolderGit2, Globe, KeyRound, ListChecks, MessageCircle, Monitor, ScrollText, Send, Settings, ShieldCheck, Sparkles, Users, Workflow, Power, UserRoundCog } from "lucide-react";

const groups = [
  {
    title: "基础与管理",
    entries: [
      { id: "instructions", label: "身份、角色与指令", icon: ScrollText },
      { id: "conversation", label: "助理启用与账号策略", icon: Power },
      { id: "setup", label: "快速引导", icon: Compass },
      { id: "manage", label: "助理管理", icon: UserRoundCog },
    ],
  },
  {
    title: "能力与工作区",
    entries: [
      { id: "skills", label: "Skills", icon: Sparkles },
      { id: "mcp", label: "MCP", icon: Settings },
      { id: "browser", label: "内置浏览器", icon: Globe },
      { id: "computer", label: "本机电脑操作", icon: Monitor },
      { id: "workspace", label: "工作区与本地项目", icon: FolderGit2 },
      { id: "desktop", label: "桌面宠物与后台", icon: Monitor, personalOnly: true },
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
      { id: "collaboration", label: "同群协作", icon: Workflow, workOnly: true },
      { id: "work_rules", label: "事件自动化", icon: Workflow, workOnly: true },
    ],
  },
  {
    title: "历史",
    entries: [
      { id: "work_tracker", label: "历史跟进清单", icon: ListChecks },
    ],
  },
] as const;

type Customization = (typeof groups)[number]["entries"][number];
export type MoriCustomizationTab = Customization["id"];

const customizations: readonly Customization[] = groups.flatMap((group) => [...group.entries]);
export type MoriCustomizationLocation = MoriCustomizationTab | "directory";
export function customizationTitle(tab: MoriCustomizationLocation): string {
  return tab === "directory" ? "自定义" : customizations.find((entry) => entry.id === tab)!.label;
}
export function assistantCustomizationGroups(isPersonal: boolean) {
  return groups.map((group) => ({
    title: group.title,
    entries: group.entries.filter((entry) => (isPersonal || !("personalOnly" in entry)) && (!isPersonal || !("workOnly" in entry))),
  }));
}
