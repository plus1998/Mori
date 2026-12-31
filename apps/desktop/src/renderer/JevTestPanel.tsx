import { UserFacingErrorText } from "./UserFacingErrorText";
import { useState } from "react";
import { SettingsButton, SettingsTextarea } from "./components/SettingsControls";
import { moriOperatorUiText as ui } from "./mori-ui-copy";
import type { JevClassification } from "../shared/assistant-topic-activity";

/** Only explicitly entered examples are tested. Never replay a private chat or dispatch business work. */
export function JevTestPanel({assistantId}:{assistantId?:string|undefined}) {
  const [draft,setDraft] = useState("");
  const [rows,setRows] = useState<Array<{input:string;result:JevClassification}>>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const run = async () => {
    const samples=draft.split("\n").map(s=>s.trim()).filter(Boolean);
    if (samples.length>8 || samples.some(s=>s.length>8000)) {setError(ui("每次最多测试八条简短消息。"));return;}
    if (busy || !samples.length || !window.eco) return;
    setBusy(true);setError("");setRows([]);
    try {
      for (const input of samples) {
        const result=await window.eco.moriOperatorClassifyMessage(input,assistantId);
        setRows(prev=>[...prev,{input,result}]);
      }
    } catch {setError(ui("测试未完成，请检查模型设置。"));} finally {setBusy(false);}
  };
  return <section className="mori-op-wizard-card"><label className="mori-op-wizard-field">
    <strong>{ui("轻分类测试")}</strong>
    <span>{ui("每行输入一条测试消息。仅调用已配置的轻分类服务，不会创建事项或向聊天发送消息。")}</span>
    <SettingsTextarea rows={2} value={draft} disabled={busy} onChange={e=>setDraft(e.target.value)} />
  </label><SettingsButton type="button" onClick={()=>void run()} disabled={busy || !draft.trim()}>{ui(busy ? "测试中…" : "测试消息")}</SettingsButton>
    {error && <p role="alert"><UserFacingErrorText error={error} /></p>}{rows.map(({input,result},i)=><p key={i} role="status">
      <strong>{input}</strong>{" · "}{result.status==="classified" ? (["related","urgent","correction","risk"] as const).map((k,index)=>
        ui(["相关","紧急","纠正","风险"][index]!)+" "+Math.round(result[k]*100)+"%").join(" · ") : ui("未进行判别")+"："+result.reason}
    </p>)}</section>;
}
