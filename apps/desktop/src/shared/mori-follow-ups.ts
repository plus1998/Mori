import type { TopicActivityStage } from "./assistant-topic-activity";
export interface MoriFollowUpRow {
  kind:"topic"|"schedule"|"legacy";
  id:string;
  title:string;
  sourceTitle:string;
  platform:"desktop"|"feishu"|"wechat";
  stage:TopicActivityStage;
  status:string;
  group:"active"|"waiting"|"history";
  nextAt?:string;
  lastAt?:string;
  summary?:string;
  objective?:string;
  revision:number;
  specRevision?:number;
  topicId?:string;
  threadId?:string;
  canReschedule:boolean;
  canCancel:boolean;
  canEditLegacy:boolean;
}
export interface MoriFollowUpCommand {
  kind:MoriFollowUpRow["kind"];
  id:string;
  revision:number;
  specRevision?:number;
  commandId:string;
  action:"reschedule"|"cancel"|"edit_legacy";
  nextAt?:string;
  title?:string;
  objective?:string;
}
