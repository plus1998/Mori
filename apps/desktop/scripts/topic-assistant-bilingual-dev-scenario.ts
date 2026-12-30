import { expect, type Page } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { moriOperatorUiKey, moriOperatorUiTranslations } from "../src/shared/mori-operator-ui-i18n";
import { assistantCustomizationGroups } from "../src/renderer/mori-assistant-customizations";
import type { WorkGroupFixture } from "./topic-work-group-dev-scenario";

const copy = (text: string, locale: "zh-CN" | "en-US") =>
  moriOperatorUiTranslations[locale][moriOperatorUiKey(text)] ?? text;

export async function runAssistantBilingualScenario(page: Page, root: string, fixture: WorkGroupFixture) {
  const sidebar=page.locator(".mori-codex-sidebar");
  const dock=page.locator(".mori-assistant-dock");
  const snapshots: Record<string, string> = {};
  const nav=page.locator(".settings-nav");
  const openSidebar = async (locale: "zh-CN" | "en-US") => {
    if (!await sidebar.isVisible()) await page.getByRole("button",{name:locale==="zh-CN"?"打开工作区卡片":"Open workspace cards"}).click();
    await expect(sidebar).toBeVisible();
  };
  async function selectAssistant(personal:boolean,locale:"zh-CN"|"en-US") {
    if(await sidebar.isVisible()) {
      const close=page.getByRole("button",{name:locale==="zh-CN"?"收起工作区卡片":"Collapse workspace cards"});
      if(await close.isVisible())await close.click();
    }
    await expect(dock).toBeVisible();
    await dock.getByRole("button",{name:personal?"Mori":"Shell 群消息验收",exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>window.eco!.moriAssistantsActiveGet())).toBe(personal?"personal":fixture.assistantId);
    await expect(page.locator(".mori-messages")).toBeVisible();
  }
  const setLanguage = async (locale:"zh-CN"|"en-US") => {
    await page.getByRole("button",{name:locale==="en-US"?"设置":"Settings",exact:true}).click();
    await nav.getByRole("button",{name:locale==="en-US"?"常规":"General",exact:true}).click();
    await page.getByRole("combobox",{name:locale==="en-US"?"语言":"Language",exact:true}).click();
    await page.getByRole("option",{name:locale==="en-US"?"English":"简体中文",exact:true}).click();
    await expect(page.locator("html")).toHaveAttribute("lang",locale);
    await nav.getByRole("button",{name:locale==="en-US"?"Back":"返回",exact:true}).click();
  };
  async function verifyGroup(locale:"zh-CN"|"en-US"){
    const feed=page.getByRole("region",{name:copy("飞书群消息",locale),exact:true});
    await expect(feed).toBeVisible();
    await expect(feed.getByText(copy("已回复",locale),{exact:true})).toHaveCount(2);
    for(const original of ["研发讨论群","运营协作群","小王","小李","订单报表已核对，字段完整。","已整理活动清单，三项正常。"])
      await expect(feed.getByText(original,{exact:true})).toBeVisible();
    await expect(feed).toContainText(copy("回复此群消息",locale));
    await expect(page.locator('.mori-composer-wrap [contenteditable="true"]')).toContainText(fixture.draft);
    await page.screenshot({path:path.join(root,"assistant-group-"+locale+".png")});
  }
  const count={zh:0,en:0};
  for (const locale of ["zh-CN","en-US"] as const){
    if(locale==="en-US") await setLanguage(locale);
    for (const personal of [false,true]){
      await selectAssistant(personal,locale);
      if(!personal)await verifyGroup(locale);
      await openSidebar(locale);
      const tabs=sidebar.getByRole("tab");
      await expect(tabs).toHaveCount(4);
      await sidebar.getByRole("tab",{name:locale==="zh-CN"?"活动":"Activity",exact:true}).click();
      await expect(sidebar.locator(".mori-activity-pending")).toBeVisible();
      await expect(sidebar.getByText(copy("待处理",locale),{exact:true})).toBeVisible();
      await sidebar.getByRole("tab",{name:locale==="zh-CN"?"跟进":"Follow-ups",exact:true}).click();
      snapshots[locale+":"+personal+":followups"]=await sidebar.innerText();
      await sidebar.getByRole("tab",{name:locale==="zh-CN"?"网页":"Web",exact:true}).click();
      snapshots[locale+":"+personal+":web"]=await sidebar.innerText();
      await sidebar.getByRole("tab",{name:copy("自定义",locale),exact:true}).click();
      for (const entry of assistantCustomizationGroups(personal).flatMap(group=>group.entries)){
        const label=copy(entry.label,locale);
        const button=sidebar.locator(".mori-sidebar-customization").filter({hasText:label});
        await expect(button).toHaveCount(1);
        console.log("Bilingual dialog "+locale+" "+(personal?"personal":"work")+" "+entry.id);
        await button.click();
        const dialog=page.locator("dialog.mori-customization-dialog[open]");
        await expect(dialog).toHaveAccessibleName(label);
        await expect(dialog.locator(".mori-customization-description")).toHaveText(copy(entry.description,locale));
        if(entry.id!=="setup")await expect(dialog.locator(".mori-settings-pane")).toBeVisible();
        // Retain actual rendered visible copy to diagnose gaps more precisely.
        snapshots[locale+":"+personal+":"+entry.id]=await dialog.innerText();
        await fs.writeFile(path.join(root,"assistant-bilingual-copy.json"), JSON.stringify({count,snapshots},null,2));
        if(["instructions","feishu","memory","vault","conversation","setup"].includes(entry.id))
          await page.screenshot({path:path.join(root,"assistant-"+(personal?"personal":"work")+"-"+entry.id+"-"+locale+".png")});
        await dialog.getByRole("button",{name:copy("关闭",locale),exact:true}).click();
        const discard=dialog.getByRole("button",{name:copy("放弃更改",locale),exact:true});
        if(await discard.isVisible())await discard.click();
        await expect(dialog).toHaveCount(0);
        count[locale==="zh-CN"?"zh":"en"]++;
      }
    }
  }
  await fs.writeFile(path.join(root,"assistant-bilingual-copy.json"), JSON.stringify({count, snapshots},null,2));
  console.log("PASS actual assistant bilingual group feed, Activity/Follow-ups/Web and all "+count.zh+" zh / "+count.en+" en customization dialogs; user/group/draft content unchanged.");
}
