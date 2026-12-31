/** Shared across all Feishu app adapters in this process (per-chat/user 5 QPS). */
export class SharedFeishuSendLimit {
  private reservations = new Map<string,number>();
  constructor(private readonly now=Date.now,private readonly sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms))){}
  async acquire(destination:string):Promise<void>{
    const now=this.now();
    const previous=this.reservations.get(destination)??now;
    const next=Math.max(now,previous);
    this.reservations.set(destination,next+205);
    if(this.reservations.size>4096)for(const [key,at] of this.reservations)if(at<=now)this.reservations.delete(key);
    if(next>now)await this.sleep(next-now);
  }
}
export const feishuSendLimit=new SharedFeishuSendLimit();
