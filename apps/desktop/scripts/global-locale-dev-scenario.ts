import fs from "node:fs/promises";
import path from "node:path";
import {expect,type Page,type ElectronApplication} from "@playwright/test";
import {SHORTCUT_DEFINITIONS} from "../src/shared/keyboard-shortcuts";
import {shortcutDisplayText} from "../src/shared/keyboard-shortcuts-i18n";

/** Real settings entry and locale switch. No new external request or permanent
 * shortcut edits; conflict and reset dialogs are cancelled. */
export async function runGlobalLocaleScenario(app:ElectronApplication,page:Page,root:string,verifyNative:boolean){
  const before=await page.evaluate(async()=>({bindings:(await window.eco!.getKeyboardShortcuts()).bindings,
    thread:(await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId}));
  await page.getByRole("button",{name:"设置",exact:true}).click();
  const nav=page.locator(".settings-nav");await expect(nav).toBeVisible();
  const nativeMenu=()=>app.evaluate(({Menu})=>Menu.getApplicationMenu()?.items.map(item=>({label:item.label,children:item.submenu?.items.map(child=>({label:child.label,accelerator:child.accelerator??null}))??[]}))??[]);
  const menuZh=await nativeMenu();
  if(verifyNative){expect(menuZh.some(m=>m.label==="文件")).toBe(true);expect(menuZh.some(m=>m.label==="视图")).toBe(true);}
  const definitions=SHORTCUT_DEFINITIONS.filter(d=>!d.platforms||d.platforms.includes("darwin"));
  const settings=page.locator(".keyboard-settings");
  const inspect=async(locale:"zh-CN"|"en-US")=>{
    const zh=locale==="zh-CN";
    await nav.getByRole("button",{name:zh?"键盘快捷键":"Keyboard shortcuts",exact:true}).click();
    await expect(settings).toBeVisible();await expect(settings.locator(".keyboard-row")).toHaveCount(definitions.length);
    const rendered=await settings.locator(".keyboard-row-copy").evaluateAll(nodes=>nodes.map(n=>({label:n.querySelector("strong")?.childNodes[0]?.textContent?.trim(),description:n.querySelector("small")?.textContent?.trim()})));
    expect(rendered.length).toBe(definitions.length);
    for(const def of definitions){
      const text=shortcutDisplayText(def.id,locale);
      expect(rendered).toContainEqual(text);
    }
    const glyphs=await settings.locator("kbd").allTextContents();expect(glyphs).toContain("⌘N");
    if(!zh){
      // Neither visible text nor ARIA/title attributes contain Chinese
      // app-owned prose. Brands, proper names and accelerator glyphs stay.
      const leaked=await settings.evaluate(node=>[node.textContent??"",...Array.from(node.querySelectorAll("[aria-label],[title],[placeholder]")).flatMap(e=>["aria-label","title","placeholder"].map(a=>e.getAttribute(a)??""))].filter(text=>/[\u3400-\u9fff]/.test(text)));
      expect(leaked).toEqual([]);
    }
    await page.screenshot({path:path.join(root,`global-shortcuts-${locale}.png`)});
    const search=settings.getByRole("searchbox",{name:zh?"搜索快捷键":"Search shortcuts",exact:true});
    await search.fill(zh?"图片库":"Image library");await expect(settings.locator(".keyboard-row")).toHaveCount(1);
    const chosen=settings.locator(".keyboard-row").first();
    await chosen.locator(".keyboard-edit").first().click();
    const dialog=page.getByRole("dialog",{name:zh?"图片库":"Image library",exact:true});
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(zh?"按下新的快捷键组合":"Press a new shortcut combination");
    await expect(dialog.locator(".keyboard-recording")).toHaveClass(/is-ready/);
    // The earlier scheduled-task shortcut conflicts with this edited binding.
    await page.keyboard.press("Meta+Shift+J");
    await expect(dialog.locator("kbd")).toContainText("⇧⌘J");
    await dialog.getByRole("button",{name:zh?"保存快捷键":"Save shortcut",exact:true}).click();
    await expect(dialog.getByRole("alert")).toContainText(zh?"定时任务":"Scheduled tasks");
    await page.screenshot({path:path.join(root,`global-shortcuts-conflict-${locale}.png`)});
    await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);
    await search.fill("no-matching-synthetic-shortcut");await expect(settings.locator(".keyboard-empty")).toHaveText(zh?"没有找到相关快捷键":"No matching shortcuts");
    await search.clear();
    await settings.getByRole("button",{name:zh?"全部重置为默认值":"Reset all to defaults",exact:true}).click();
    const reset=page.getByRole("dialog",{name:zh?"重置所有快捷键？":"Reset all shortcuts?",exact:true});
    await expect(reset).toBeVisible();
    await expect(reset.getByRole("button",{name:zh?"重置":"Reset",exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,`global-shortcuts-reset-${locale}.png`)});
    await reset.getByRole("button",{name:zh?"取消":"Cancel",exact:true}).click();
    return rendered.length;
  };
  const inspectMcp=async(locale:"zh-CN"|"en-US")=>{
    const zh=locale==="zh-CN",content=page.locator(".settings-content");
    await nav.getByRole("button",{name:zh?"MCP 连接器":"MCP servers",exact:true}).click();
    await content.getByRole("button",{name:zh?"添加服务器":"Add server",exact:true}).click();
    await expect(content.getByRole("heading",{name:zh?"添加连接器":"Add MCP server",exact:true})).toBeVisible();
    await content.getByRole("button",{name:zh?"添加环境变量":"Add variable",exact:true}).click();
    await expect(content.getByPlaceholder(zh?"变量名":"Variable name",{exact:true})).toBeVisible();
    await expect(content.getByPlaceholder(zh?"变量值":"Variable value",{exact:true})).toBeVisible();
    await page.screenshot({path:path.join(root,`global-mcp-variables-${locale}.png`)});
    // Leave without saving the draft server.
    await nav.getByRole("button",{name:zh?"常规":"General",exact:true}).click();
  };
  const zhCount=await inspect("zh-CN");await inspectMcp("zh-CN");
  await nav.getByRole("button",{name:"常规",exact:true}).click();
  await page.getByRole("combobox",{name:"语言",exact:true}).click();
  await page.getByRole("option",{name:"English",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("lang","en-US");
  if(verifyNative)await expect.poll(async()=>(await nativeMenu()).some(m=>m.label==="File")).toBe(true);
  const menuEn=await nativeMenu();
  if(verifyNative){expect(menuEn.some(m=>m.label==="View")).toBe(true);expect(menuEn.some(m=>m.children.some(c=>c.label==="New conversation"||c.label==="New Chat"))).toBe(true);}
  const enCount=await inspect("en-US");await inspectMcp("en-US");
  // Verify other global settings pages' basic actual English headings.
  const enabledPages=await nav.locator("button").allTextContents();
  expect(enabledPages).toContain("Keyboard shortcuts");
  const known=["General","Provider","Git","Skills","MCP servers","Video generation","Creative Drawing","Harness","Multi-Agents","SubAgents","Context","Storage","Connection","Browser","Computer Use"];
  const inspectedPages:string[]=[];
  for(const name of known){
    const button=nav.getByRole("button",{name,exact:true});
    if(await button.count()===1){await button.click();await expect(page.locator(".settings-content")).toBeVisible();inspectedPages.push(name);}
  }
  await nav.getByRole("button",{name:"General",exact:true}).click();
  await page.getByRole("combobox",{name:"Language",exact:true}).click();
  await page.getByRole("option",{name:"简体中文",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("lang","zh-CN");
  await nav.getByRole("button",{name:"返回",exact:true}).click();
  const after=await page.evaluate(async()=>({bindings:(await window.eco!.getKeyboardShortcuts()).bindings,
    thread:(await window.eco!.moriAssistantSnapshot(undefined,false,"personal")).currentThreadId}));
  expect(after).toEqual(before);
  await fs.writeFile(path.join(root,"global-locale-reconciliation.json"),JSON.stringify({zhCount,enCount,englishNoCjk:true,actualConflictAndCancel:true,resetCancelled:true,bindingsAndThreadUnchanged:true,nativeVerified:verifyNative,menuZh,menuEn,inspectedPages,mcpVariablePlaceholdersBothLanguages:true},null,2));
  console.log("PASS real desktop global locale and all shortcut labels/descriptions/search/record conflict/reset in English and Chinese; persisted bindings unchanged.");
}
