import type {
  RequestCardRecord, DispatchJobRecord, OperatorMemoryProposalRecord, DocWriteRequestRecord,
} from "./im-operator";
import type { TopicShareCandidate,TopicSidebarView } from "./assistant-topic-activity";

export type PendingActivityApproval =
  | {kind:"request";record:RequestCardRecord;ref:string;token:string;actionable:true}
  | {kind:"draft";record:DispatchJobRecord;ref:string;token:string;actionable:boolean}
  | {kind:"memory";record:OperatorMemoryProposalRecord;ref:string;token:string;actionable:true}
  | {kind:"document";record:DocWriteRequestRecord;ref:string;token:string;actionable:true}
  | {kind:"share";record:TopicShareCandidate;ref:string;token:string;actionable:boolean};

export interface PendingActivityApprovalSnapshot {
  /** Host-stamped projection revision; absent only for pure store fixtures. */
  revision?:number;
  pendingTopics?:TopicSidebarView;
  approvals:PendingActivityApproval[];
  projects:Array<{projectPath:string;displayName:string}>;
  chatNames:Record<string,string>;
  channelNames:Record<string,string>;
  memberNames:Record<string,string>;
}
export type PendingActivityApprovalCommand = {ref:string;token:string} & (
  | {kind:"request";action:"approve_review"|"reject";projectPathOverride?:string;note?:string}
  | {kind:"draft";action:"send"|"discard";editedReplyText?:string}
  | {kind:"memory";action:"approve"|"reject"}
  | {kind:"document";action:"approve"|"reject"}
  | {kind:"share";action:"share"}
);
export interface PendingActivityApprovalResult {
  state:"approved"|"rejected"|"sent"|"discarded"|"unknown"|"failed"|"submitted";
}

/** Current selected owner main-window projection, never broadcast to other windows. */
export interface PendingActivityChanged {
  assistantId:string;
  revision:number;
  snapshot?:PendingActivityApprovalSnapshot;
}
