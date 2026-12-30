import type {PendingActivityApprovalSnapshot,PendingActivityChanged} from "../shared/mori-activity-pending";

export interface PendingActivityReadState {
  snapshot?:PendingActivityApprovalSnapshot|undefined;
  loading:boolean;
  error:boolean;
}
export const initialPendingActivityRead:PendingActivityReadState={loading:true,error:false};

/** A single flight and one trailing request per selected assistant. Generic
 * change bursts never cancel a usable first response or replace a settled UI
 * with a loader. The owner-only push is authoritative and revision-fenced. */
export class PendingActivityReader {
  private state:PendingActivityReadState=initialPendingActivityRead;
  private version=-1;
  private live=true;
  private queued=false;
  private running:Promise<void>|undefined;
  private timer:ReturnType<typeof setTimeout>|undefined;
  constructor(private assistantId:string,
    private read:()=>Promise<PendingActivityApprovalSnapshot>,
    private onState:(state:PendingActivityReadState)=>void,
    private delay=180,private timeout=5000){}
  private commit(state:PendingActivityReadState){
    if(!this.live)return;
    this.state=state;
    this.onState(state);
  }
  push(event:PendingActivityChanged){
    if(!this.live||event.assistantId!==this.assistantId||event.revision<=this.version)return;
    this.version=event.revision;
    this.commit({snapshot:event.snapshot,loading:false,error:!event.snapshot});
  }
  schedule(){
    if(!this.live)return;
    if(this.running){this.queued=true;return;}
    if(this.timer!==undefined)return;
    this.timer=setTimeout(()=>{this.timer=undefined;void this.refresh();},this.delay);
  }
  async refresh():Promise<void>{
    if(!this.live)return;
    if(this.timer!==undefined){clearTimeout(this.timer);this.timer=undefined;}
    if(this.running){this.queued=true;return this.running;}
    const floor=this.version;
    const task=async()=>{
      let deadline:ReturnType<typeof setTimeout>|undefined;
      try{
        const result=await Promise.race([Promise.resolve().then(this.read),
          new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(Error("pending activity read timeout")),this.timeout);})]);
        if(!this.live)return;
        const revision=result.revision??floor;
        // A delayed response can never restore a removed approval or Topic.
        if(revision<this.version||(revision===this.version&&this.version>floor))return;
        this.version=Math.max(this.version,revision);
        this.commit({snapshot:result,loading:false,error:false});
      }catch{
        if(this.live&&this.version===floor){
          // No reliable current access: clear potentially revoked records,
          // show unavailable instead of asserting that there is nothing to do.
          this.commit({loading:false,error:true});
        }
      }finally{if(deadline!==undefined)clearTimeout(deadline);}
    };
    this.running=task();
    try{await this.running;}
    finally{
      this.running=undefined;
      if(this.live&&this.queued){this.queued=false;this.schedule();}
    }
  }
  dispose(){
    this.live=false;this.queued=false;
    if(this.timer!==undefined)clearTimeout(this.timer);
  }
}
