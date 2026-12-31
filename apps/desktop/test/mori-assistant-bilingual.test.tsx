import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { i18n } from "../src/renderer/i18n";
import { moriOperatorUiText } from "../src/renderer/mori-ui-copy";
import { moriOperatorUiKey, moriOperatorUiTranslations } from "../src/shared/mori-operator-ui-i18n";
import { WorkAssistantGroupFeed } from "../src/renderer/WorkAssistantGroupFeed";
import { PendingActivityList } from "../src/renderer/MoriActivityPending";
import { MORI_TRAY_TEXT } from "../src/renderer/mori-tray-i18n";
import { evaluatePersonalSetupReadiness } from "../src/shared/operator-setup-readiness";
import type { WorkGroupFeed } from "../src/shared/work-group-feed";

test("assistant copy catalog has bilingual, matching interpolation keys without conflicting duplicates",()=>{
  const source = ts.createSourceFile("mori-operator-ui-i18n.ts",
    readFileSync(new URL("../src/shared/mori-operator-ui-i18n.ts", import.meta.url),"utf8"),ts.ScriptTarget.Latest,true);
  const seen=new Map<string,string>();
  const variables=(s:string)=>[...s.matchAll(/\{\{([\w.]+)\}\}/g)].map(m=>m[1]).sort();
  const walk=(node:ts.Node)=>{
    if(ts.isArrayLiteralExpression(node)&&node.elements.length===2){
      const [zh,en]=node.elements;
      if(zh&&en&&ts.isStringLiteral(zh)&&ts.isStringLiteral(en)){
        const key=moriOperatorUiKey(zh.text),former=seen.get(key);
        if(former!==undefined)expect(en.text).toBe(former);
        seen.set(key,en.text);
        expect(en.text.trim()).not.toBe("");
        expect(variables(en.text)).toEqual(variables(zh.text));
      }
    }
    ts.forEachChild(node,walk);
  };
  walk(source);
  expect(seen.size).toBeGreaterThan(1500);
  expect(Object.keys(moriOperatorUiTranslations["zh-CN"]).sort()).toEqual(Object.keys(moriOperatorUiTranslations["en-US"]).sort());
  expect(Object.keys(MORI_TRAY_TEXT["zh-CN"]).sort()).toEqual(Object.keys(MORI_TRAY_TEXT["en-US"]).sort());
});

test("assistant bilingual group and pending UI preserve exact user content, and readiness only changes display copy",async()=>{
  const previous=i18n.language;
  const data:WorkGroupFeed={ assistantId:"fixture",more:true,messages:[{
    key:"one",group:"合成群",sender:"小李",at:"2026-12-30T01:00:00Z",text:"用户原文不翻译",recalled:false,status:"replied",
    replies:[{key:"reply",sender:"Shell",at:"2026-12-30T01:01:00Z",text:"模型原文不翻译",recalled:false,previewOnly:true,previewLength:12000}],
  }]};
  try{
    const original=evaluatePersonalSetupReadiness();
    for(const locale of ["zh-CN","en-US"] as const){
      await i18n.changeLanguage(locale);
      const html=renderToStaticMarkup(<WorkAssistantGroupFeed view={data} canShowMore showMore={()=>{}}/>);
      for(const unchanged of ["合成群","小李","用户原文不翻译","模型原文不翻译","Shell"])expect(html).toContain(unchanged);
      expect(html).toContain(locale==="en-US"?"Feishu group messages":"飞书群消息");
      expect(html).toContain(locale==="en-US"?"Replied":"已回复");
      expect(html).toContain(locale==="en-US"?"Showing the first 12,000":"显示本地发送记录的前 12000");
      const pending=renderToStaticMarkup(<PendingActivityList rows={[]} loading={false} error={false} onSelect={()=>{}} onReload={()=>{}}/>);
      expect(pending).toContain(locale==="en-US"?"Pending":"待处理");
      const diagnostic=evaluatePersonalSetupReadiness(undefined,undefined,moriOperatorUiText);
      expect(diagnostic.checks.map(({id,status,severity})=>({id,status,severity}))).toEqual(original.checks.map(({id,status,severity})=>({id,status,severity})));
      expect(diagnostic.steps.map(({id,status,blockingCount,warningCount})=>({id,status,blockingCount,warningCount}))).toEqual(original.steps.map(({id,status,blockingCount,warningCount})=>({id,status,blockingCount,warningCount})));
      expect(diagnostic.steps[0]!.title).toBe(locale==="en-US"?"1. Identity and model":"1. 身份与模型");
      const name="中文原名称 / {{v0}} / fixture.ts";
      expect(moriOperatorUiText("切换到 {{v0}}",{v0:name})).toContain(name);
      expect(moriOperatorUiText("已用 {{v0}}%",{v0:47})).toBe(locale==="en-US"?"47% used":"已用 47%");
    }
  }finally{await i18n.changeLanguage(previous);}
});
