/** Actual Electron composer overlay geometry. Uses genuine rendered history,
 * not a synthetic screenshot or a CSS-only transparency assertion. */
import fs from "node:fs/promises";
import path from "node:path";
import { expect,type Page } from "@playwright/test";

export async function verifyTopicPanelSurface(page:Page,root:string,theme:"light"|"dark",withItems:boolean,options:{queue?:boolean;requireBehindText?:boolean;positionLongGroup?:boolean;compact?:boolean}={}) {
  const panel=page.locator(".mori-input-overlays > .ma-panel");
  const toggle=panel.getByRole("button",{name:/话题与事项|Topics and work/});
  const input=page.locator(".mori-composer-wrap .composer-primary");
  const feed=page.locator(".mori-messages");
  const queue=page.locator(".mori-input-overlays .follow-up-queue");
  await expect(panel).toBeVisible({timeout:30000});
  await expect(toggle).toBeVisible();await expect(input).toBeVisible();
  if(await toggle.getAttribute("aria-expanded")==="true")await toggle.click();
  const themeState=async()=>await panel.evaluate(el=>{
    const overlay=el.parentElement!,wrap=el.closest(".mori-composer-wrap")!,input=wrap.querySelector(".composer-primary")!,
      feed=document.querySelector(".mori-messages") as HTMLElement,stack=overlay.parentElement!,
      fill=(n:Element)=>getComputedStyle(n).backgroundColor,rect=(n:Element)=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height,width:r.width};};
    const pr=rect(el),ir=rect(input),fr=rect(feed),or=rect(overlay),wr=rect(wrap),qs=overlay.querySelector(".follow-up-queue");
    const list=el.querySelector(".ma-list");
    return {panelFill:fill(el),overlayFill:fill(overlay),stackFill:fill(stack),wrapperFill:fill(wrap),
      panelBorder:getComputedStyle(el).borderTopWidth,panelRadius:getComputedStyle(el).borderTopLeftRadius,
      panelBlur:getComputedStyle(el).backdropFilter,overlayPosition:getComputedStyle(overlay).position,
      overlayPointer:getComputedStyle(overlay).pointerEvents,panelPointer:getComputedStyle(el).pointerEvents,
      wrapperBefore:getComputedStyle(wrap,"::before").content,overlayBefore:getComputedStyle(overlay,"::before").content,
      fills:Array.from(el.querySelectorAll(".ma-overview,.ma-list,.ma-topic>header,.ma-item-control,.ma-decision,.ma-result,.ma-panel-toggle,.ma-task-toggle"),fill),
      composerFill:fill(input),panelHeight:pr.height,composerGap:ir.top-pr.bottom,panelRect:pr,feedRect:fr,inputRect:ir,overlayRect:or,wrapRect:wr,
      feedHeight:feed.clientHeight,feedScrollTop:feed.scrollTop,feedScrollHeight:feed.scrollHeight,feedDetached:feed.classList.contains("is-reading-detached"),
      behindFeed:pr.top<fr.bottom-2&&pr.bottom>fr.top+2,
      gutterLeft:pr.left-wr.left,gutterRight:wr.right-pr.right,
      queue:qs?{rect:rect(qs),fill:fill(qs),border:getComputedStyle(qs).borderTopWidth,radius:getComputedStyle(qs).borderTopLeftRadius,blur:getComputedStyle(qs).backdropFilter}:null,
      list:list?{height:list.clientHeight,scrollHeight:list.scrollHeight,overflow:getComputedStyle(list).overflowY,maxHeight:getComputedStyle(list).maxHeight}:null};
  });
  const initial=await themeState();
  if(options.requireBehindText){
    expect(initial.feedScrollHeight-initial.feedHeight).toBeGreaterThan(300);
    // A real upward reading gesture detaches automatic follow-end. The tests
    // below verify that changing overlay disclosure does not shift this reader.
    const fr=initial.feedRect;
    await page.mouse.move(fr.left+Math.min(fr.width/2,200),fr.top+Math.min(fr.height/3,120));
    await page.mouse.wheel(0,-600);
    await expect.poll(async()=> (await themeState()).feedDetached).toBe(true);
    await page.waitForTimeout(150);
    if(options.positionLongGroup){
      const long=feed.locator(".work-group-feed-body").filter({hasText:"长回复末尾：确认记录完整。"}).first();
      await long.evaluate(el=>{
        const scroller=el.closest(".mori-messages")!;const r=el.getBoundingClientRect(),f=scroller.getBoundingClientRect();
        scroller.scrollTop+=r.top+r.height/2-(f.bottom-90);
      });
      await page.waitForTimeout(100);
    }
  }
  const collapsed=await themeState();
  const check=(state:Awaited<ReturnType<typeof themeState>>)=>{
    expect(state.overlayPosition).toBe("absolute");
    for(const fill of [state.overlayFill,state.stackFill,state.wrapperFill])expect(fill).toBe("rgba(0, 0, 0, 0)");
    expect(state.panelFill).not.toBe("rgba(0, 0, 0, 0)");
    expect(state.panelBorder).toBe("1px");expect(state.panelRadius).toBe("16px");
    expect(state.panelBlur).toContain("blur(18px)");
    expect(state.overlayPointer).toBe("none");expect(state.panelPointer).toBe("auto");
    expect(state.fills.every(c=>c==="rgba(0, 0, 0, 0)")).toBe(true);
    expect(state.composerFill).not.toBe("rgba(0, 0, 0, 0)");
    expect(state.behindFeed).toBe(true);
    expect(state.gutterLeft).toBeGreaterThan(5);expect(state.gutterRight).toBeGreaterThan(5);
    // Both real queue and topic share the standard 16px tucked overlap. The
    // editor's surface covers only the panel's reserved bottom padding.
    expect(Math.abs(state.composerGap+16)).toBeLessThanOrEqual(2);
    if(options.queue){
      expect(state.queue).not.toBeNull();expect(state.queue!.fill).toBe(state.panelFill);
      expect(state.queue!.border).toBe(state.panelBorder);expect(state.queue!.radius).toBe(state.panelRadius);
      expect(state.queue!.blur).toBe(state.panelBlur);
      expect(state.panelRect.top-state.queue!.rect.bottom).toBeGreaterThanOrEqual(5);
    }
  };
  const sameFeed=(before:Awaited<ReturnType<typeof themeState>>,after:Awaited<ReturnType<typeof themeState>>)=>{
    expect(Math.abs(after.feedHeight-before.feedHeight)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.feedRect.bottom-before.feedRect.bottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.inputRect.top-before.inputRect.top)).toBeLessThanOrEqual(1);
    if(before.feedDetached)expect(Math.abs(after.feedScrollTop-before.feedScrollTop)).toBeLessThanOrEqual(3);
  };
  const label=`topic-panel-${withItems?"items":"empty"}-${theme}${options.queue?"-queue":""}${options.compact?"-compact":""}`;
  check(collapsed);expect(collapsed.list).toBeNull();
  await page.screenshot({path:path.join(root,label+"-collapsed.png")});
  await toggle.focus();await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  const focus=await toggle.evaluate(el=>({outline:getComputedStyle(el).outlineWidth,style:getComputedStyle(el).outlineStyle}));
  expect(focus.outline).toBe("2px");expect(focus.style).toBe("solid");
  if(withItems){
    await expect(panel.locator(".ma-task")).not.toHaveCount(0);
    const item=panel.locator(".ma-task-toggle").first();
    if(await item.getAttribute("aria-expanded")==="false")await item.click();
    await expect(panel.locator(".ma-task-body").first()).toBeVisible();
  }else{
    await expect(panel.locator(".ma-task")).toHaveCount(0);await expect(panel.locator(".ma-empty").first()).toBeVisible();
  }
  await page.waitForTimeout(100);
  const expanded=await themeState();check(expanded);sameFeed(collapsed,expanded);
  expect(expanded.panelHeight).toBeGreaterThan(collapsed.panelHeight);
  expect(expanded.list?.overflow).toBe("auto");expect(expanded.list!.height).toBeLessThanOrEqual(350);
  let reachedBottom=true;
  if(expanded.list!.scrollHeight>expanded.list!.height+1){
    reachedBottom=await panel.locator(".ma-list").evaluate(el=>{el.scrollTop=el.scrollHeight;const reached=el.scrollTop+el.clientHeight>=el.scrollHeight-1;el.scrollTop=0;return reached;});
  }
  expect(reachedBottom).toBe(true);
  // Actual hit testing against rendered text. Search nearby reading positions
  // after detaching, not a mock DOM. A point outside the surface must resolve
  // to the underlying feed; a text line can continue underneath the card.
  const witness=async()=>await panel.evaluate(el=>{
    const feed=document.querySelector(".mori-messages") as HTMLElement,pr=el.getBoundingClientRect(),fr=feed.getBoundingClientRect();
    const queue=el.parentElement!.querySelector(".follow-up-queue")?.getBoundingClientRect();
    const gap=queue&&pr.top>queue.bottom?{top:queue.bottom,bottom:pr.top}:undefined;
    const withinFeed=(x:number,y:number)=>{const hit=document.elementFromPoint(x,y);return !!hit&&feed.contains(hit);};
    const result={left:0,right:0,behind:0,gap:0,sideHit:false,gapHit:gap?withinFeed((pr.left+pr.right)/2,(gap.top+gap.bottom)/2):undefined};
    const y=(Math.max(pr.top,fr.top)+Math.min(pr.bottom,fr.bottom))/2;
    result.sideHit=withinFeed(pr.left-3,y)&&withinFeed(pr.right+3,y);
    const walker=document.createTreeWalker(feed,NodeFilter.SHOW_TEXT);let node:Node|null;
    while((node=walker.nextNode())){
      if(!node.textContent?.trim()||node.textContent.trim().length<4)continue;
      const range=document.createRange();range.selectNodeContents(node);
      for(const r of range.getClientRects()){
        const y=r.y+r.height/2;
        if(y<fr.top+2||y>fr.bottom-2)continue;
        if(y>pr.top&&y<Math.min(pr.bottom,fr.bottom)){
          if(r.left<pr.left-3&&r.right>pr.left+3&&withinFeed(pr.left-3,y))result.left++;
          if(r.right>pr.right+3&&r.left<pr.right-3&&withinFeed(pr.right+3,y))result.right++;
          if(r.left<pr.right-5&&r.right>pr.left+5&&document.elementsFromPoint(Math.max(pr.left+5,Math.min(r.right-2,(pr.left+pr.right)/2)),y).some(n=>feed.contains(n)))result.behind++;
        }
        if(gap&&y>gap.top&&y<gap.bottom&&withinFeed((Math.max(r.left,pr.left)+Math.min(r.right,pr.right))/2,y))result.gap++;
      }
    }
    return result;
  });
  let visibleProof=await witness();
  if(options.requireBehindText){
    // A deterministic, nearby actual reading position makes enough real text
    // extend across the two inset margins for visual comparison.
    for(let i=0;i<15&&(!visibleProof.left||!visibleProof.behind||!visibleProof.sideHit||(options.positionLongGroup&&!visibleProof.right)||(options.queue&&!visibleProof.gapHit));i++){
      await feed.evaluate(el=>{el.scrollTop=Math.max(0,el.scrollTop-35);});
      visibleProof=await witness();
    }
    expect(visibleProof.sideHit).toBe(true);expect(visibleProof.behind).toBeGreaterThan(0);expect(visibleProof.left).toBeGreaterThan(0);
    if(options.positionLongGroup)expect(visibleProof.right).toBeGreaterThan(0);
    if(options.queue)expect(visibleProof.gapHit).toBe(true);
  }
  await toggle.evaluate(el=>(el as HTMLElement).blur());
  await page.screenshot({path:path.join(root,label+"-expanded.png")});
  let elevatedQueue:unknown,elevatedLatest:unknown;
  if(options.queue){
    const beforeQueueExpand=await themeState();
    const expand=queue.getByRole("button",{name:"展开排队消息",exact:true});
    await expect(expand).toBeVisible();await expand.click();
    await expect(queue).toHaveClass(/is-expanded/);await page.waitForTimeout(350);
    const both=await themeState();check(both);sameFeed(beforeQueueExpand,both);
    expect(both.panelRect.top-both.queue!.rect.bottom).toBeGreaterThanOrEqual(5);
    // Expanded stack must remain below the actual reading viewport's top,
    // even in a short native window, so its header stays reachable.
    expect(both.queue!.rect.top).toBeGreaterThanOrEqual(both.feedRect.top-2);
    await page.screenshot({path:path.join(root,label+"-both-expanded.png")});
    elevatedQueue=both;
    const queueRows=queue.locator(".follow-up-queue-rows");
    expect(await queueRows.evaluate(el=>{el.scrollTop=el.scrollHeight;const reached=el.scrollTop+el.clientHeight>=el.scrollHeight-1;el.scrollTop=0;return reached;})).toBe(true);
    // Latest position must clear both actual expanded cards, not just the
    // compact queue placeholder; scrolling history still leaves the feed tall.
    await feed.focus();await feed.press("End");
    await expect.poll(async()=> {const s=await themeState();return s.feedScrollHeight-s.feedScrollTop-s.feedHeight;},{timeout:5000}).toBeLessThanOrEqual(4);
    elevatedLatest=await feed.locator(".activity-scroll-anchor").evaluate(el=>{
      const r=el.getBoundingClientRect(),top=document.querySelector(".mori-input-overlays .follow-up-queue")!.getBoundingClientRect().top;
      return {anchorBottom:r.bottom,queueTop:top,clear:r.bottom<=top+2};
    });
    expect((elevatedLatest as {clear:boolean}).clear).toBe(true);
    await queue.getByRole("button",{name:"收起排队消息",exact:true}).click();await expect(queue).not.toHaveClass(/is-elevated/);
  }
  let latestWithOverlay:unknown;
  if(options.requireBehindText){
    await feed.focus();await feed.press("End");
    await expect.poll(async()=> {const s=await themeState();return s.feedScrollHeight-s.feedScrollTop-s.feedHeight;},{timeout:5000}).toBeLessThanOrEqual(4);
    latestWithOverlay=await feed.locator(".activity-scroll-anchor").evaluate(el=>{
      const anchor=el.getBoundingClientRect(),overlay=document.querySelector(".mori-input-overlays")!.getBoundingClientRect();return {anchorBottom:anchor.bottom,overlayTop:overlay.top,clear:anchor.bottom<=overlay.top+2};
    });
    expect((latestWithOverlay as {clear:boolean}).clear).toBe(true);
  }
  const beforeClose=await themeState();await toggle.click();await expect(toggle).toHaveAttribute("aria-expanded","false");
  await expect(panel.locator(".ma-list")).toHaveCount(0);await expect(input).toBeVisible();
  await page.waitForTimeout(100);const recollapsed=await themeState();sameFeed(beforeClose,recollapsed);
  if(options.requireBehindText){
    await feed.focus();await feed.press("End");
    await expect.poll(async()=> {const s=await themeState();return s.feedScrollHeight-s.feedScrollTop-s.feedHeight;},{timeout:5000}).toBeLessThanOrEqual(4);
  }
  await fs.writeFile(path.join(root,label+".json"),JSON.stringify({theme,withItems,collapsed,expanded,focus,reachedBottom,visibleProof,elevatedQueue,elevatedLatest,latestWithOverlay,recollapsed},null,2));
  console.log(`PASS actual ${theme} ${withItems?"populated":"empty"} Topic overlay: same feed viewport, inset glass surface, actual history hit-testing, keyboard disclosure and bounded list.`);
}
