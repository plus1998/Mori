import type { DatabaseSync } from "node:sqlite";

/** Read the provider's original structured event, not local abort/idle or generated
 * assistant output. V2-only stores normalize run.attempt.* to request.* for display. */
export function nativeProjectStopEvidence(db:DatabaseSync, threadId:string, attemptId?:string):
  {state:"confirmed"|"unknown";evidence?:string} {
  if(!attemptId)return {state:"unknown"};
  const has=(name:string)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type IN ('table','view')").get(name);
  for(const view of ["conversation_provider_events_v2","thread_run_events"] as const){
    if(!has(view))continue;
    const row=db.prepare(`SELECT id FROM ${view} WHERE thread_id=? AND run_attempt_id=?
      AND scope IN ('main','both') AND event_type IN ('request.completed','request.failed','request.cancelled','run.attempt.completed','run.attempt.failed','run.attempt.cancelled')
      AND json_extract(metadata_json,'$.codexMethod')='turn/completed'
      AND json_type(metadata_json,'$.turnId')='text' AND trim(json_extract(metadata_json,'$.turnId'))!=''
      AND json_extract(metadata_json,'$.status') IN ('interrupted','completed','failed')
      AND coalesce(json_extract(metadata_json,'$.subagentChildTurn'),0)=0 LIMIT 1`).get(threadId,attemptId);
    if(typeof row?.id==="string")return {state:"confirmed",evidence:row.id};
  }
  return {state:"unknown"};
}



/** Keep a factual pointer, not a copy of the worker's private output, in its business result. */
export function nativeProjectOutputRef(db:DatabaseSync,threadId:string,attemptId:string):{messageId:string;turnId:string}|undefined {
  if(!attemptId || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_messages_v2'").get())return;
  const row=db.prepare(`SELECT message_id,turn_id FROM conversation_messages_v2 WHERE conversation_id=? AND run_id=? AND is_deleted=0
    AND role='assistant' AND channel='answer' AND status='final' AND coalesce(agent_id,'')='' AND coalesce(agent_instance_id,'')=''
    ORDER BY created_seq DESC,version_seq DESC LIMIT 1`).get(threadId,attemptId);
  if(typeof row?.message_id==="string" && typeof row.turn_id==="string")return {messageId:row.message_id,turnId:row.turn_id};
}
