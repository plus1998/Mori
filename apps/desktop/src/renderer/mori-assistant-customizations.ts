import { BookOpen, Brain, Compass, FolderGit2, Globe, KeyRound, MessageCircle, Monitor, ScrollText, Send, Settings, ShieldCheck, Sparkles, Users, Workflow, Power } from "lucide-react";

const groups = [
  {
    title: "助理",
    entries: [
      { id: "instructions", label: "角色与指令", description: "修改名称、头像、角色、简介和助理指令。", icon: ScrollText },
      { id: "conversation", label: "启用与账号", description: "启用助理，选择账号及账号切换方式。模型在对话中选择。", icon: Power },
      { id: "setup", label: "快速引导", description: "按步骤完成首次设置。", icon: Compass },
      { id: "desktop", label: "桌面宠物", description: "设置桌面宠物、悬浮入口和后台运行。", icon: Monitor, personalOnly: true },
      { id: "work_rules", label: "任务规则", description: "设置执行完成、失败等情况的处理方式。", icon: Workflow, workOnly: true },
    ],
  },
  {
    title: "工具",
    entries: [
      { id: "skills", label: "技能", description: "选择助理可以使用的 Skills。", icon: Sparkles },
      { id: "mcp", label: "外部工具", description: "选择助理可使用的 MCP 服务和调用确认方式。", icon: Settings },
      { id: "browser", label: "浏览器", description: "允许助理使用独立的内置浏览器。", icon: Globe },
      { id: "computer", label: "电脑操作", description: "允许助理查看和操作本机应用。", icon: Monitor },
      { id: "workspace", label: "工作区", description: "设置 Git 仓库以及可访问的本地项目范围。", icon: FolderGit2 },
    ],
  },
  {
    title: "资料",
    entries: [
      { id: "vault", label: "密码箱", description: "保存密码和密钥，设置写入确认方式。", icon: KeyRound },
      { id: "knowledge", label: "知识库", description: "添加、整理和管理助理可查阅的资料。", icon: BookOpen },
      { id: "memory", label: "记忆库", description: "查看、修改和整理助理记住的信息。", icon: Brain },
    ],
  },
  {
    title: "消息与权限",
    entries: [
      { id: "feishu", label: "飞书", description: "配置飞书机器人、消息接收与连接。", icon: Send },
      { id: "wechat", label: "微信", description: "连接微信并管理消息接收。", icon: MessageCircle, personalOnly: true },
      { id: "policy", label: "消息规则", description: "设置消息分类、接收频率、回复风格、执行权限和发送前审核。", icon: ShieldCheck },
      { id: "projects", label: "项目授权", description: "为助理接入项目，管理项目描述和执行权限。", icon: FolderGit2 },
      { id: "members", label: "成员权限", description: "管理成员、本人身份与成员授权。", icon: Users },
      { id: "collaboration", label: "群内协作", description: "允许已授权的工作助理在同一个群中协作。", icon: Workflow, workOnly: true },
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
export function customizationDescription(tab: MoriCustomizationLocation): string | undefined {
  return tab === "directory" ? undefined : customizations.find((entry) => entry.id === tab)!.description;
}
export function assistantCustomizationGroups(isPersonal: boolean) {
  return groups.map((group) => ({
    title: group.title,
    entries: group.entries.filter((entry) => (isPersonal || !("personalOnly" in entry)) && (!isPersonal || !("workOnly" in entry))),
  }));
}
