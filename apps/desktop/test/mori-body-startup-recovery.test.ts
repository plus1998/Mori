import {expect,test} from "bun:test";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ConversationV2Store} from "../src/main/conversation-v2-store";
import {ordinaryQueuedAcceptedPrompts} from "../src/main/conversation-follow-up-accepted-prompt";

test("cold startup separates original Mori body receipts from project queue recovery and recognizes only the proved pre-native failure",()=>{
  const dir=mkdtempSync(join(tmpdir(),"mori-body-startup-")),file=join(dir,"state.sqlite");
  let db=new DatabaseSync(file),v2=new ConversationV2Store(db);
  try{
    v2.initialize();
    const accepted=(id:string,principalId="mori-assistant",thread="main")=>v2.sendMessage({
      principalId,conversationId:thread,clientCommandId:id,messageId:"mori-user-"+id,turnId:"mori-run-"+id,text:"synthetic body receipt",
    });
    const correct=accepted("smsg_safe"),body=accepted("another-body"),old=accepted("smsg_old"),otherFailure=accepted("smsg_other"),attempted=accepted("smsg_attempted");
    const spoof=accepted("smsg_spoof","external","project");
    const ordinary=v2.sendMessage({principalId:"mori-assistant",conversationId:"work",clientCommandId:"project-ordinary",text:"synthetic project command"});
    const fail=(m:typeof old,reason:string)=>v2.append({conversationId:m.conversationId,eventId:"fail-"+m.messageId,
      sourceEventKey:"desktop:user:accepted-failed:"+m.conversationId+":"+m.messageId,
      type:"message.finalized",messageId:m.messageId,turnId:m.turnId,occurredAt:"2026-12-29T00:00:00.000Z",payload:{status:"failed",reason}});
    const beforeNative="Cannot read properties of undefined (reading 'clearArmedHandoff')";
    fail(old,beforeNative);fail(otherFailure,"Native transport disconnected");fail(attempted,beforeNative);
    v2.append({conversationId:attempted.conversationId,eventId:"native-run-started",type:"run.started",turnId:attempted.turnId,runId:"native-attempt",
      occurredAt:"2026-12-29T00:00:01.000Z",payload:{status:"running"}});
    db.close();db=new DatabaseSync(file);v2=new ConversationV2Store(db);v2.initialize();
    const ordinaryIds=ordinaryQueuedAcceptedPrompts(v2).map(m=>m.messageId);
    expect(ordinaryIds).toContain(ordinary.messageId);
    expect(ordinaryIds).toContain(spoof.messageId); // a prefix doesn't establish ownership
    expect(ordinaryIds).not.toContain(correct.messageId);
    expect(ordinaryIds).not.toContain(body.messageId);
    for(const m of [correct,body])expect(v2.getMessage(m.conversationId,m.messageId)?.status).toBe("queued");
    expect(v2.hasMoriResultStartupFailure(v2.getMessage(old.conversationId,old.messageId)!)).toBe(true);
    expect(v2.hasMoriResultStartupFailure(v2.getMessage(otherFailure.conversationId,otherFailure.messageId)!)).toBe(false);
    expect(v2.hasMoriResultStartupFailure(v2.getMessage(attempted.conversationId,attempted.messageId)!)).toBe(false);
    // Even the exact historical failure cannot apply once there is a native
    // attempt; preserve failure history and actual run in one event transaction.
    v2.appendBatch([
      {conversationId:old.conversationId,eventId:"maintenance-received",type:"message.finalized",messageId:old.messageId,
        turnId:old.turnId,runId:old.turnId,occurredAt:"2026-12-29T00:00:02.000Z",payload:{status:"final",authority:"maintenance",reason:"mori-result-startup-owner-repair"}},
      {conversationId:old.conversationId,eventId:"body-run-started",type:"run.started",turnId:old.turnId,runId:old.turnId,
        occurredAt:"2026-12-29T00:00:02.000Z",payload:{status:"running"}},
    ]);
    expect(v2.getMessage(old.conversationId,old.messageId)?.status).toBe("final");
    expect(v2.hasMoriResultStartupFailure(v2.getMessage(old.conversationId,old.messageId)!)).toBe(false);
    expect(db.prepare("SELECT count(*) n FROM conversation_events_v2 WHERE event_id=?").get("fail-"+old.messageId)?.n).toBe(1);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
