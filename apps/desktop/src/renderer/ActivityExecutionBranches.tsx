import type { TopicActivityCommand,TopicActivityControl,TopicActivityItem,TopicActivityBranch } from "../shared/assistant-topic-activity";
import { SettingsButton } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";

/** A confirmation captures the real branch/question or the exact stoppable set. */
export type ActivityChoice = Pick<TopicActivityCommand,"action"|"branchToken"|"stopAllToken"|"decisionToken">;
const controls=new Set<TopicActivityControl>(["append","revise","stop","resume","approve","reject","answer"]);
const decisionActions=new Set<TopicActivityControl>(["approve","reject","answer"]);
export const sameActivityChoice=(a:ActivityChoice,b:ActivityChoice)=>
  a.action===b.action&&a.branchToken===b.branchToken&&a.stopAllToken===b.stopAllToken&&a.decisionToken===b.decisionToken;
export const multiActivityBranches=(item:TopicActivityItem)=>(item.branches?.length??0)>1;
export function activityChoices(item:TopicActivityItem,ownerToken:(action:TopicActivityControl)=>string|undefined):ActivityChoice[]{
  const branches=item.branches??[],multi=multiActivityBranches(item),choices:ActivityChoice[]=[];
  for(const action of item.actions){
    if(controls.has(action)&&branches.length){
      if(action==="stop"&&multi&&item.stopAllToken)choices.push({action,stopAllToken:item.stopAllToken});
      for(const branch of branches){
        if(!branch.actions.includes(action))continue;
        if(decisionActions.has(action)&&!branch.decision?.token)continue;
        choices.push({action,branchToken:branch.token,...(decisionActions.has(action)?{decisionToken:branch.decision!.token}:{})});
      }
    }else{
      const token=ownerToken(action);
      if((decisionActions.has(action)||["review","waive_review","retry_review"].includes(action))&&!token)continue;
      choices.push({action,...(token?{decisionToken:token}:{})});
    }
  }
  return choices;
}
export const activityChoiceKey=(choice:ActivityChoice)=>JSON.stringify(choice);
export function activityChoiceLabel(choice:ActivityChoice,labels:Partial<Record<TopicActivityControl,string>>,multi:boolean){
  if(choice.stopAllToken)return "停止全部当前工作";
  if(multi&&choice.branchToken&&choice.action==="stop")return "停止此项工作";
  return labels[choice.action]??choice.action;
}
const branchStage:Record<TopicActivityBranch["stage"],string>={
  received:"已收到",queued:"已排队",running:"执行中",decision:"待确认",review:"执行完成，待核对",review_pending:"验收待核对",user_review:"待你验收",
  done:"已完成",stopping:"正在确认停止",stopped:"已停止",historical:"历史执行",blocked:"遇到阻碍",reconcile:"待核对",changes:"需要修订",
};
const inputStage={submitted:"补充正在送达",accepted:"已接收补充，尚未确认读取",consumed:"补充已实际读取",unknown:"补充送达待核对",rejected:"补充未送达"};
/** Actual per-execution states, not a second task tracker. Tokens are never shown. */
export function ActivityExecutionBranches({item,choices,labels,busy,editing,onChoose}:{
  item:TopicActivityItem;choices:ActivityChoice[];labels:Partial<Record<TopicActivityControl,string>>;
  busy:boolean;editing:boolean;onChoose:(choice:ActivityChoice)=>void;
}){
  if(!multiActivityBranches(item))return null;
  const rank=(b:TopicActivityBranch)=>b.stage==="decision"?0:b.stage==="reconcile"?1:b.stage==="stopping"?2:b.stage==="running"?3:4;
  const branches=[...item.branches!].sort((a,b)=>rank(a)-rank(b));
  return <div className="ma-branches" aria-label={ui("各项工作进度")}>
    {branches.map(branch=><section className="ma-branch" key={branch.token}>
      <div className="ma-branch-heading"><strong>{branch.title}</strong><small>{ui(branchStage[branch.stage]??"待核对")}</small></div>
      {branch.previousVersion&&<small>{ui("原目标版本")}</small>}
      {branch.progress&&branch.progress!==branchStage[branch.stage]&&
        !(branch.progress==="执行中"&&branch.stage!=="running")&&<p className="ma-text">{branch.progress}</p>}
      {branch.inputStatus&&<small>{ui(inputStage[branch.inputStatus])}</small>}
      {branch.decision&&<section className="ma-decision"><strong>{branch.decision.prompt}</strong>{branch.decision.detail&&<pre>{branch.decision.detail}</pre>}</section>}
      {branch.result&&<p className="ma-text">{branch.result}</p>}
      {branch.files?.map((file,i)=><small key={i}>{file}</small>)}
      {!editing&&<div className="ma-actions">{choices.filter(c=>c.branchToken===branch.token).map(c=><SettingsButton type="button" key={activityChoiceKey(c)}
        disabled={busy} onClick={()=>onChoose(c)}>{ui(activityChoiceLabel(c,labels,true))}</SettingsButton>)}</div>}
    </section>)}
    {item.branches!.some(b=>b.stage==="reconcile"||b.stage==="stopping")&&<small>{ui("停止请求不等于已经停止；待核对的工作将保留原记录。")}</small>}
  </div>;
}
