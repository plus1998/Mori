import type {TopicBusinessState,TopicExecutionState} from "./mori-topic";

/** Topic business state is authoritative; legacy work-tracker status is a
 * compatible projection, not an independent way to reopen or close work. */
export function topicBusinessTerminal(state:TopicBusinessState|string|undefined):boolean {
  return state==="accepted"||state==="cancelled"||state==="legacy_closed";
}
export function topicWorkStatus(state:TopicBusinessState|string|undefined,legacy:string):string{
  if(state==="accepted")return "done";
  if(state==="cancelled")return "cancelled";
  if(state&&state!=="legacy_closed"&&(legacy==="done"||legacy==="cancelled"))return "active";
  return legacy;
}
export function topicBusinessReviewAllowed(state:TopicBusinessState|string,decision:"accepted"|"changes_requested"|"cancelled"):boolean {
  if(topicBusinessTerminal(state))return false;
  if(decision==="accepted")return state==="awaiting_review";
  if(decision==="changes_requested")return state==="open"||state==="awaiting_review";
  return state==="open"||state==="awaiting_review"||state==="changes_requested";
}
export function topicBusinessCanReceiveSuccess(state:TopicBusinessState|string):boolean{
  return state==="open"||state==="awaiting_review"||state==="changes_requested";
}

/** Objective execution readiness is not a business verdict. A definite failed
 * or cancelled sibling is evidence Main can weigh, not a veto. Uncertain
 * effects, unresolved native work and unverified success remain a hard fence. */
export type TopicReviewExecution = {state:TopicExecutionState;specRevision:number;receipt?:unknown;superseded?:boolean};
export function topicExecutionKnownTerminal(f:TopicReviewExecution):boolean {
  if(f.receipt && typeof f.receipt==="object" && "needsReconciliation" in f.receipt && f.receipt.needsReconciliation)return false;
  return f.state==="failed"||f.state==="cancelled"||f.state==="succeeded"&&f.receipt!=null;
}
export function topicExecutionReadyForReview(facts:readonly TopicReviewExecution[],specRevision:number):boolean {
  const live=facts.filter(f=>!f.superseded);
  return live.some(f=>f.specRevision===specRevision&&f.state==="succeeded"&&topicExecutionKnownTerminal(f)) &&
    live.every(topicExecutionKnownTerminal);
}
