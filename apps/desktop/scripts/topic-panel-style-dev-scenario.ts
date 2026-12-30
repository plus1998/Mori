/** Actual Electron renderer geometry, using the normal assistant composer.
 * The caller loads a real isolated app/profile, changes its genuine theme,
 * and seeds either no desktop work or the normal work-item workflow. */
import fs from "node:fs/promises";
import path from "node:path";
import { expect,type Page } from "@playwright/test";

export async function verifyTopicPanelSurface(page:Page,root:string,theme:"light"|"dark",withItems:boolean) {
  const panel=page.locator(".mori-composer-wrap > .ma-panel");
  const toggle=panel.getByRole("button",{name:/话题与事项|Topics and work/});
  const input=page.locator(".mori-composer-wrap .composer-primary");
  await expect(panel).toBeVisible({timeout:30000});
  await expect(toggle).toBeVisible();
  await expect(input).toBeVisible();
  if(await toggle.getAttribute("aria-expanded")==="true")await toggle.click();
  const themeState=async()=>await panel.evaluate(el=>{
    const wrap=el.parentElement!,input=wrap.querySelector(".composer-primary")!,
      fill=(n:Element)=>getComputedStyle(n).backgroundColor;
    const pr=el.getBoundingClientRect(),ir=input.getBoundingClientRect();
    const list=el.querySelector(".ma-list");
    return {panelFill:fill(el),wrapperFill:fill(wrap),panelBorder:getComputedStyle(el).borderTopWidth,
      fills:Array.from(el.querySelectorAll(".ma-overview,.ma-list,.ma-topic>header,.ma-item-control,.ma-decision,.ma-result,.ma-panel-toggle,.ma-task-toggle"),fill),
      composerFill:fill(input),panelHeight:pr.height,composerGap:ir.top-pr.bottom,
      list:list?{height:list.clientHeight,scrollHeight:list.scrollHeight,overflow:getComputedStyle(list).overflowY,maxHeight:getComputedStyle(list).maxHeight}:null};
  });
  const collapsed=await themeState();
  const check=(state:Awaited<ReturnType<typeof themeState>>)=>{
    expect(state.panelFill).toBe("rgba(0, 0, 0, 0)");
    expect(state.wrapperFill).toBe("rgba(0, 0, 0, 0)");
    expect(state.panelBorder).toBe("0px");
    expect(state.fills.every(c=>c==="rgba(0, 0, 0, 0)")).toBe(true);
    expect(state.composerFill).not.toBe("rgba(0, 0, 0, 0)");
    expect(state.composerGap).toBeGreaterThanOrEqual(0);
  };
  const label=`topic-panel-${withItems?"items":"empty"}-${theme}`;
  check(collapsed);
  expect(collapsed.list).toBeNull();
  await page.screenshot({path:path.join(root,label+"-collapsed.png")});
  await toggle.focus();
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  const focus=await toggle.evaluate(el=>({outline:getComputedStyle(el).outlineWidth,style:getComputedStyle(el).outlineStyle}));
  expect(focus.outline).toBe("2px");expect(focus.style).toBe("solid");
  if(withItems){
    await expect(panel.locator(".ma-task")).not.toHaveCount(0);
    // Open a real work-item detail; action/review fields must remain unfilled.
    const item=panel.locator(".ma-task-toggle").first();
    if(await item.getAttribute("aria-expanded")==="false")await item.click();
    await expect(panel.locator(".ma-task-body").first()).toBeVisible();
  }else{
    await expect(panel.locator(".ma-task")).toHaveCount(0);
    await expect(panel.locator(".ma-empty").first()).toBeVisible();
  }
  const expanded=await themeState();check(expanded);
  expect(expanded.panelHeight).toBeGreaterThan(collapsed.panelHeight);
  expect(expanded.list?.overflow).toBe("auto");
  expect(expanded.list!.height).toBeLessThanOrEqual(350);
  let reachedBottom=true;
  if(expanded.list!.scrollHeight>expanded.list!.height+1){
    reachedBottom=await panel.locator(".ma-list").evaluate(el=>{
      el.scrollTop=el.scrollHeight;
      const reached=el.scrollTop+el.clientHeight>=el.scrollHeight-1;
      el.scrollTop=0;
      return reached;
    });
  }
  expect(reachedBottom).toBe(true);
  await toggle.evaluate(el=>(el as HTMLElement).blur());
  await page.screenshot({path:path.join(root,label+"-expanded.png")});
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  await expect(panel.locator(".ma-list")).toHaveCount(0);
  await expect(input).toBeVisible();
  await fs.writeFile(path.join(root,label+".json"),JSON.stringify({theme,withItems,collapsed,expanded,focus,reachedBottom},null,2));
  console.log(`PASS actual ${theme} ${withItems?"populated":"empty"} transparent work summary with independent composer, keyboard disclosure, and bounded list.`);
}
