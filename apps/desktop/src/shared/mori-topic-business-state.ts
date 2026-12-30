import type {TopicBusinessState} from "./mori-topic";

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
