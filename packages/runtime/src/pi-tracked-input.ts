import { randomUUID } from "node:crypto";

/** Only for host-authored messages. Ordinary Pi user input keeps the existing input/extension path. */
const kind = "eco.session-message";
interface TrackingSession {
  readonly isStreaming: boolean;
  subscribe(cb: (event: unknown) => void): () => void;
  sendCustomMessage(message: {customType:string;content:string;display:boolean;details:{commandId:string;token:string}}, options:{deliverAs:"steer"}):Promise<void>;
}
export interface PiInputObservation {
  commandId: string;
  onConsumed(nativeReceipt: string): void;
  onUnconfirmed(): void;
}
export type PiTrackedInputDisposition = "accepted" | "not_delivered" | "unknown";
function obj(input:unknown):Record<string,unknown> {
  return input!==null && typeof input==="object"?input as Record<string,unknown>:{};
}

/** A native custom message maps to user content in Pi's LLM request, but also carries a
 * private typed identity. A queue write is NOT consumption. Identical textual commands
 * in the same run cannot acknowledge one another. */
export class PiTrackedInputs {
  private pending=new Map<string,{token:string;commandId:string;seen:PiInputObservation}>();
  private unsubscribe?: () => void;
  private closed=false;
  constructor(private readonly session:TrackingSession) {}
  private unwatch():void {if(!this.pending.size && this.unsubscribe){this.unsubscribe();delete this.unsubscribe;}}
  private end(pending:{token:string;commandId:string;seen:PiInputObservation}, consumed:boolean):void {
    if(!this.pending.delete(pending.token)) return;
    try {if(consumed)pending.seen.onConsumed(pending.token);else pending.seen.onUnconfirmed();}
    catch {/* receipt storage unavailable: leave the durable Bus claim uncertain, never replay */}
  }
  private watch():void {
    this.unsubscribe??=this.session.subscribe(raw=>{
      const e=obj(raw);
      if(e.type==="message_end") {
        const m=obj(e.message),d=obj(m.details);
        if(m.role!=="custom" || m.customType!==kind || typeof d.token!=="string")return;
        const p=this.pending.get(d.token);
        if(p && d.commandId===p.commandId)this.end(p,true);
      }else if(e.type==="agent_settled"){
        for(const p of this.pending.values())this.end(p,false);
      }
      this.unwatch();
    });
  }
  async steer(text:string,seen:PiInputObservation):Promise<PiTrackedInputDisposition> {
    if(this.closed || !this.session.isStreaming)return "not_delivered";
    const token=randomUUID(), p={token,commandId:seen.commandId,seen};
    this.pending.set(token,p);
    try {
      this.watch();
      // No await between checking the original live session and entering its native API.
      if(!this.session.isStreaming){this.pending.delete(token);this.unwatch();return "not_delivered";}
      await this.session.sendCustomMessage({customType:kind,content:text,display:false,details:{commandId:p.commandId,token}},
        {deliverAs:"steer"});
      return "accepted";
    }catch{
      this.end(p,false);this.unwatch();return "unknown";
    }
  }
  close():void {
    this.closed=true;
    for(const p of this.pending.values())this.end(p,false);
    this.unwatch();
  }
}

