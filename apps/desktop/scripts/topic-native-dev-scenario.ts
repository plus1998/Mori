import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page } from "@playwright/test";
type Fact = {
  kind: string;
  worker?: string;
  thread?: string;
  model?: string;
  provider?: string;
  modelProvider?: string;
  effort?: string;
  text?: string;
  value?: string;
  turn?: string;
  name?: string;
  reason?: string;
  answer?: string;
};
export async function runNativeTopicScenario(
  page: Page,
  root: string,
  profile: string,
  port: number,
  projectOrigin = false,
  modelComposer = false,
  branchControls = false,
) {
  const readFacts = async (): Promise<Fact[]> => {
    try {
      return (await fs.readFile(path.join(root, "native-facts.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((s) => JSON.parse(s));
    } catch {
      return [];
    }
  };
  async function awaitFact(check: (f: Fact[]) => boolean, label: string, ms = 35_000) {
    const end = Date.now() + ms;
    let rows: Fact[] = [];
    while (Date.now() < end) {
      rows = await readFacts();
      const bad = rows.find((x) => (x.kind === "tool_error" || x.kind === "turn_error")&&
        !(branchControls&&x.name==="mori_run_project_bash"&&x.worker==="approval-二"&&x.reason==="提问已取消。"&&
          rows.some(r=>r.kind==="interrupted"&&r.worker===x.worker)));
      if (bad) throw Error(label + ": " + JSON.stringify(bad));
      if (check(rows)) return rows;
      await new Promise((r) => setTimeout(r, 170));
    }
    const screen = await page
      .locator("body")
      .innerText()
      .catch(() => "");
    await fs.writeFile(path.join(root, "last-ui.txt"), screen);
    throw Error(
      "Timed out " +
        label +
        "; synthetic harness facts=" +
        JSON.stringify(rows.slice(-6)) +
        "; last UI saved in " +
        root +
        "/last-ui.txt",
    );
  }
  await page.evaluate(
    async ({ port }) => {
      await window.eco.saveProvider({
        id: "mori-topic-fixture",
        name: "离线验收样本",
        baseUrl: "http://127.0.0.1:" + port + "/v1",
        enabled: true,
        defaultModel: "topic-fixture-model",
        apiCompat: "openai_responses",
      });
      await window.eco.saveCandidateModel({
        id: "topic-fixture-candidate",
        providerId: "mori-topic-fixture",
        modelId: "topic-fixture-model",
        displayName: "离线样本",
        manualSpec: { contextTokens: 32768,supportsReasoning:true },
        apiCompat: "openai_responses",
      });
      const s = await window.eco.moriAssistantSnapshot(undefined, false, "personal");
      await window.eco.moriAssistantSaveSettings(
        {
          ...s.settings,
          enabled: true,
          accountMode: "manual",
          agent: "codex",
          modelSource: "custom",
          providerId: "mori-topic-fixture",
          model: "topic-fixture-model",
          reasoningEffort: "high",
          backgroundEnabled: false,
          builtInBrowserEnabled: false,
          computerUseEnabled: false,
          wechatEnabled: false,
          projectScopeMode: "allowlist",
          skillKeys: [],
          mcpServerIds: [],
          accountIds: [],
        },
        "personal",
      );
      await window.eco.moriAssistantOpenMainConversation("personal");
    },
    { port },
  );
  if(modelComposer){
    const snapshot=()=>page.evaluate(async()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    const offered=(await snapshot()).customProviders.find(p=>p.id==="mori-topic-fixture")!.models.find(m=>m.candidateModelId==="topic-fixture-candidate")!;
    expect(offered).toBeTruthy();
    const harness=page.getByRole("button",{name:"Harness",exact:true});
    const menu=page.getByRole("listbox",{name:"Harness",exact:true});
    const dialog=page.locator(".composer-main-model-picker[role=dialog]");
    const route=page.locator(".mori-conversation-route");
    const labels={pi:"Pi",claude:"Claude Code",codex:"Codex",grok:"Grok",antigravity:"Antigravity"};
    const recovered=[];
    const restoreView=async()=>{
      await page.waitForFunction(()=>!!window.eco?.moriAssistantSnapshot,undefined,{timeout:30000});
      if(!await harness.isVisible())await page.getByRole("button",{name:"Mori",exact:true}).click({timeout:30000});
      await expect(harness).toBeVisible();
    };
    const choice=(label:string)=>menu.getByRole("option",{name:label,exact:true});
    const openHarness=async()=>{await expect(harness).toBeEnabled();await harness.click();await expect(menu).toBeVisible();};
    const choose=async(label:string)=>{await openHarness();await choice(label).click();await expect(menu).toBeHidden();};
    // Real light and dark theme tokens, original candidate route, menu checked state, loaded
    // brand assets, viewport-clamped position, native select absent, and keyboard dismissal.
    for(const theme of ["light","dark"] as const){
      await page.evaluate(value=>localStorage.setItem("eco.app-theme",value),theme);
      await page.reload();await restoreView();
      await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
      await expect(route.locator('select[aria-label="Harness"]')).toHaveCount(0);
      await expect(harness).toHaveAttribute("aria-haspopup","listbox");
      await expect(harness).toContainText("Codex");
      await openHarness();
      const expectedLabels=["推荐账号","Codex","Pi","Claude Code","Grok","Antigravity"];
      for(const label of expectedLabels)await expect(choice(label)).toHaveCount(1);
      await expect(menu.getByRole("option")).toHaveCount(6);
      await expect(choice("Codex")).toHaveAttribute("aria-selected","true");
      await expect(choice("Codex")).toBeFocused();
      await expect.poll(()=>menu.locator("img").evaluateAll(imgs=>imgs.length===5&&imgs.every(img=>(img as HTMLImageElement).complete&&(img as HTMLImageElement).naturalWidth>0))).toBe(true);
      const geometry=await menu.evaluate(e=>{const b=e.getBoundingClientRect();return {left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:innerWidth,height:innerHeight,bg:getComputedStyle(e).backgroundColor};});
      expect(geometry.left).toBeGreaterThanOrEqual(0);expect(geometry.top).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(geometry.width);expect(geometry.bottom).toBeLessThanOrEqual(geometry.height);
      await page.screenshot({path:path.join(root,"composer-harness-"+theme+".png")});
      await menu.screenshot({path:path.join(root,"composer-harness-menu-"+theme+".png")});
      await page.keyboard.press("End");await expect(choice("Antigravity")).toBeFocused();
      await page.keyboard.press("ArrowUp");await expect(choice("Grok")).toBeFocused();
      await page.keyboard.press("Home");await expect(choice("推荐账号")).toBeFocused();
      await page.keyboard.press("Escape");await expect(menu).toBeHidden();await expect(harness).toBeFocused();
      expect((await snapshot()).settings.agent).toBe("codex");
      await openHarness();
      const input=page.locator('.mori-composer-wrap [contenteditable="true"]').filter({visible:true}).last();
      await input.click();await expect(menu).toBeHidden();expect((await snapshot()).settings.agent).toBe("codex");
    }
    // Grok and Antigravity are still valid harness choices. A clean isolated
    // profile has no ACP accounts, so selecting then cancelling must not
    // commit an incomplete route or contact a real account.
    for(const core of ["grok","antigravity"] as const){
      await choose(labels[core]);
      await expect(harness).toContainText(labels[core]);
      await expect(dialog).toBeVisible();
      expect((await snapshot()).settings.agent).toBe("codex");
      await expect(route).toHaveAttribute("data-route-pending","true");
      await route.getByRole("button",{name:"取消",exact:true}).click();
      await expect(harness).toContainText("Codex");
      await expect(route).not.toHaveAttribute("data-route-pending","true");
      await expect(dialog).toBeHidden();
    }
    // Recommended is a real persisted route, not a decorative menu item.
    await choose("推荐账号");
    await expect.poll(async()=>(await snapshot()).settings.accountMode).toBe("recommended");
    await expect(harness).toContainText("推荐账号");
    for(const core of ["pi","claude","codex"] as const){
      const before=(await snapshot()).settings;
      await expect(harness).toBeEnabled();
      if(core==="claude"){
        await harness.focus();
        await harness.press("ArrowDown");await expect(menu).toBeVisible();
        await expect(choice("Pi")).toBeFocused();
        await page.keyboard.press("ArrowDown");await expect(choice("Claude Code")).toBeFocused();
        await page.keyboard.press("Enter");await expect(menu).toBeHidden();
      }else await choose(labels[core]);
      await expect(dialog).toBeVisible();
      // The model dialog owns focus after choosing a different Harness, so
      // the field select must not steal focus back on the next animation frame.
      await expect.poll(()=>dialog.evaluate(e=>e.contains(document.activeElement))).toBe(true);
      expect((await snapshot()).settings.agent).toBe(before.agent);
      expect((await snapshot()).settings.accountMode).toBe(before.accountMode);
      await page.screenshot({path:path.join(root,"composer-model-"+core+".png")});
      await dialog.locator(".composer-main-model-picker-model-grid").getByRole("button",{name:offered.label,exact:true}).click({timeout:12000});
      await expect.poll(async()=>{const r=(await snapshot()).settings;return [r.agent,r.providerId,r.model,r.accountMode]}).toEqual([core,"mori-topic-fixture",offered.id,"manual"]);
      await expect(harness).toContainText(labels[core]);
      recovered.push({core,model:(await snapshot()).settings.model,provider:(await snapshot()).settings.providerId});
      if(await dialog.isVisible())await page.keyboard.press("Escape");
    }
    // Confirm exact configured route persisted across a renderer reload, not just the dropdown state.
    const onDisk=JSON.parse(await fs.readFile(path.join(profile,"mori-assistant.json"),"utf8"));
    expect(onDisk.settings).toMatchObject({agent:"codex",providerId:"mori-topic-fixture",model:offered.id});
    await page.reload();await restoreView();
    await expect(harness).toContainText("Codex");
    await page.locator(".mori-conversation-route").getByRole("button",{name:/主模型/}).click();
    const slider=dialog.getByRole("slider");
    await expect(slider).toBeVisible();
    // Preserve and exercise the actual strength control in the composer; high is the deterministic
    // fixture's supported native reasoning setting. An unchanged choice still must persist safely.
    const setEffortKey=async(key:string,expected:string)=>{
      if(!await dialog.isVisible())await page.locator(".mori-conversation-route").getByRole("button",{name:/主模型/}).click();
      await expect(slider).toBeEnabled();
      await slider.focus();
      await slider.press(key);
      await expect.poll(async()=>(await snapshot()).settings.reasoningEffort).toBe(expected);
      await expect(harness).toBeEnabled();
    };
    await setEffortKey("End","max");
    await page.screenshot({path:path.join(root,"composer-model-max.png")});
    await setEffortKey("ArrowLeft","xhigh");
    await setEffortKey("ArrowLeft","high");
    await page.screenshot({path:path.join(root,"composer-model-effort.png")});
    await page.keyboard.press("Escape");
    await page.locator(".mori-conversation-route").evaluate(el=>el instanceof HTMLElement&&el.blur());
    await fs.writeFile(path.join(root,"composer-model-reconciliation.json"),JSON.stringify({routes:recovered,settings:(await snapshot()).settings.reasoningEffort},null,2));
    console.log("PASS shared Harness listbox light/dark + keyboard/focus/close, recommended persistence, ACP cancel, Pi/Claude/Codex model persistence.");
  }
  async function send(text: string) {
    const box = page
      .locator(
        '.mori-assistant-chat [contenteditable="true"],.mori-composer [contenteditable="true"],.mori-assistant-panel [contenteditable="true"],[contenteditable="true"][role="textbox"]',
      )
      .filter({ visible: true })
      .last();
    await box.waitFor({ state: "visible", timeout: 15_000 });
    await box.fill(text);
    await box.press("Enter");
  }
  if(branchControls){
    // The real vault/approval service will ask about this synthetic only key.
    // No use of real user's Keychain or network: the outer smoke sandbox is mandatory.
    await page.evaluate(()=>window.eco!.moriAssistantVaultSave({key:"branch-fixture",name:"合成审批密钥",value:"synthetic-branch-only",approvalMode:"always_ask"},"personal"));
    const primary=async()=>(await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"))).primaryDesktopThreadId;
    let before=await primary();
    let feed:Awaited<ReturnType<ReturnType<Page["locator"]>["elementHandle"]>>|undefined;
    let composer:Awaited<ReturnType<ReturnType<Page["locator"]>["elementHandle"]>>|undefined;
    const sidebar=page.locator(".mori-codex-sidebar");
    if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    for(const n of ["一","二"]){
      await send("请并行核对样本"+n+"，一项需要授权，另一项持续执行。");
      await awaitFact(rows=>rows.some(x=>x.kind==="parallel_worker_started"&&x.worker==="approval-"+n)&&
        rows.some(x=>x.kind==="parallel_worker_started"&&x.worker==="running-"+n),"two native branches "+n,60_000);
      before??=await primary();expect(before).toBeTruthy();
      feed??=await page.locator(".mori-messages").elementHandle();composer??=await page.locator(".mori-composer-wrap").elementHandle();
      const pending=sidebar.locator(".mori-activity-pending");
      const activeGroup=sidebar.getByRole("region",{name:"进行中",exact:true});
      await expect(activeGroup.getByRole("button",{name:new RegExp("并行核对"+n)})).toBeVisible({timeout:15000});
      await pending.getByRole("button",{name:"待确认：并行核对事项"+n,exact:true}).click({timeout:30000});
      const dialog=page.locator("dialog.mori-pending-dialog[open]");
      const early=dialog.locator(".ma-branch").filter({hasText:"较早需授权"+n});
      const later=dialog.locator(".ma-branch").filter({hasText:"较晚在执行"+n});
      await expect(early.getByText("待确认",{exact:true})).toBeVisible();
      await expect(later.locator(".ma-branch-heading").getByText("执行中",{exact:true})).toBeVisible();
      await expect(early.getByRole("button",{name:"仅允许此次操作",exact:true})).toBeVisible();
      await expect(dialog.getByRole("button",{name:"停止全部当前工作",exact:true})).toBeVisible();
      await expect(later.getByRole("button",{name:/编辑目标|修订事项目标/})).toHaveCount(0);
      await page.screenshot({path:path.join(root,"parallel-"+n+"-both.png")});
      if(n==="一"){
        await later.getByRole("button",{name:"停止此项工作",exact:true}).click();
        await dialog.getByRole("button",{name:"确认",exact:true}).click();
        await awaitFact(rows=>rows.some(x=>x.kind==="interrupted"&&x.worker==="running-"+n),"exact later stop",20000);
        await expect(later.locator(".ma-branch-heading").getByText("已停止",{exact:true})).toBeVisible({timeout:15000});
        await expect(early.getByRole("button",{name:"仅允许此次操作",exact:true})).toBeVisible();
        await expect(sidebar.getByRole("region",{name:"未完成",exact:true}).getByRole("button",{name:/并行核对一/})).toBeVisible({timeout:15000});
        await expect(activeGroup.getByRole("button",{name:/并行核对一/})).toHaveCount(0);
        await page.screenshot({path:path.join(root,"parallel-earlier-approval-retained.png")});
        await early.getByRole("button",{name:"仅允许此次操作",exact:true}).click();
        await dialog.getByRole("button",{name:"确认",exact:true}).click();
        await awaitFact(rows=>rows.some(x=>x.kind==="parallel_approval_resolved"&&x.worker==="approval-"+n)&&
          rows.some(x=>x.kind==="completed"&&x.worker==="approval-"+n),"earlier genuine approval",25000);
      }else{
        await dialog.getByRole("button",{name:"停止全部当前工作",exact:true}).click();
        await dialog.getByRole("button",{name:"确认",exact:true}).click();
        await awaitFact(rows=>["approval-二","running-二"].every(worker=>rows.some(x=>x.kind==="interrupted"&&x.worker===worker)),"both native stops",25000);
      }
      if(await dialog.isVisible())await dialog.getByRole("button",{name:"关闭",exact:true}).click();
      await expect(pending.getByRole("button",{name:"待确认：并行核对事项"+n,exact:true})).toHaveCount(0,{timeout:15000});
      expect(await primary()).toBe(before);
    }
    await send("直接执行分组样本");
    await awaitFact(rows=>rows.some(x=>x.kind==="direct_group_started"),"real direct Main work",20000);
    const directActive=sidebar.getByRole("region",{name:"进行中",exact:true}).getByRole("button",{name:/直接处理活动/});
    await expect(directActive).toBeVisible({timeout:15000});
    await directActive.click();
    await expect(sidebar.getByRole("button",{name:/直接执行事项.*执行中/})).toBeVisible();
    await page.screenshot({path:path.join(root,"direct-execution-in-progress.png")});
    await sidebar.getByRole("button",{name:"返回活动",exact:true}).click();
    await fs.writeFile(path.join(root,"release-direct-group"),"ok");
    await awaitFact(rows=>rows.some(x=>x.kind==="direct_review_started"),"real active Main internal review",25000);
    await expect(directActive).toBeVisible({timeout:10000});
    await page.screenshot({path:path.join(root,"active-main-review-in-progress.png")});
    await fs.writeFile(path.join(root,"release-direct-review"),"ok");
    await expect(sidebar.getByRole("region",{name:"未完成",exact:true}).getByRole("button",{name:/直接处理活动/})).toBeVisible({timeout:15000});
    await expect(directActive).toHaveCount(0);
    const view=await page.evaluate(()=>window.eco!.moriAssistantTopicSidebar("personal"));
    const groups=view.topics.filter(t=>t.title.startsWith("并行核对"));
    expect(groups).toHaveLength(2);expect(groups.every(t=>t.sessions.length===0&&t.detailContext?.platform==="desktop")).toBe(true);
    expect(await feed!.evaluate(e=>e.isConnected&&document.querySelector(".mori-messages")===e)).toBe(true);
    expect(await composer!.evaluate(e=>e.isConnected&&document.querySelector(".mori-composer-wrap")===e)).toBe(true);
    for(const topic of groups){
      await sidebar.getByRole("button",{name:new RegExp(topic.title)}).first().click();
      await expect(sidebar.getByRole("button",{name:"新话题判断",exact:true})).toHaveCount(0);
      await expect(sidebar.getByText(topic.summary!,{exact:true})).toBeVisible();
      await page.screenshot({path:path.join(root,"parallel-activity-"+topic.title+".png")});
      await sidebar.getByRole("button",{name:"返回活动",exact:true}).click();
    }
    await page.screenshot({path:path.join(root,"parallel-activities-no-main-link.png")});
    const db=new DatabaseSync(path.join(profile,"eco-coding.sqlite"),{readOnly:true});
    const readReceipts=()=>db.prepare("SELECT endpoint_state,COUNT(*) AS n FROM session_messages WHERE meta_kind='endpoint.cancel' GROUP BY endpoint_state").all();
    await expect.poll(()=>readReceipts(),{timeout:15000}).toEqual([{endpoint_state:"stopped",n:3}]);
    const receipts=readReceipts();db.close();
    await fs.writeFile(path.join(root,"parallel-reconciliation.json"),JSON.stringify({nativeFacts:await readFacts(),receipts,topicSessions:groups.map(t=>({title:t.title,linkedSessions:t.sessions.length})),directAndReviewInProgressOnlyWhileNative:true,primaryUnchanged:true},null,2));
    console.log("PASS genuine two branches / earlier approval / exact single stop / both native stops / no Main linked sessions.");
    return;
  }
  if (projectOrigin) {
    const project = path.join(root, "topic-project-fixture");
    await fs.mkdir(project, { recursive: true });
    await page.evaluate(async (project) => {
      const api = window.eco!;
      const workflow = await api.getWorkflowSettings();
      await api.saveWorkflowSettings({
        ...workflow,
        defaultOrchestrationSelection: {
          mainModel: {
            providerId: "mori-topic-fixture",
            modelId: "topic-fixture-model",
            candidateModelId: "topic-fixture-candidate",
            apiCompat: "openai_responses",
            thinkingEffort: "high",
          },
          mainPrompt: { mode: "builtin" },
          subagents: { mode: "none" },
        },
      });
      await api.openWorkspacePath(project);
      // This native project has no subagent model/tool role in the scenario. Explicitly keep its approved
      // role set empty via the real, versioned project setting; do not emulate or bypass a role-policy hook.
      const roles = await api.getProjectSubagentSettings({ workspacePath: project, coreKind: "codex" });
      if (roles.roles.some((r) => r.enabled))
        await api.saveProjectSubagentSettings({
          workspacePath: project,
          coreKind: "codex",
          expectedRevision: roles.revision,
          roles: roles.roles.map((r) => ({ ...r, enabled: false })),
        });
      api.syncWorkspaceProjectList([{ path: project, name: "隔离样例项目" }]);
      await api.moriOperatorSaveProjectProfile(
        {
          projectPath: project,
          displayName: "隔离样例项目",
          enabledForOperator: true,
          defaultDispatchMode: "manual",
          defaultCoreKind: "codex",
          defaultProviderId: "mori-topic-fixture",
          defaultModelId: "topic-fixture-model",
        },
        "personal",
      );
    }, project);
    await send("在已打开的样例项目里核对本地提示，并打开原项目会话，我会在那里修改工作目标。");
    await awaitFact(
      (f) => f.some((x) => x.kind === "project_open"),
      "authorized native project opened from assistant",
      50_000,
    );
    const card = page.locator(".ma-project-goal");
    await expect(card.getByRole("button", { name: /修改所属事项目标.*核对提示/ })).toBeVisible({
      timeout: 20_000,
    });
    await card.getByRole("button", { name: /修改所属事项目标/ }).click();
    await expect(card.getByRole("textbox")).toHaveValue("核对当前本地提示");
    await card.getByRole("textbox").fill("同时核对英文提示");
    await page.screenshot({ path: path.join(root, "project-original-edit.png") });
    await card.getByRole("button", { name: "确认", exact: true }).click();
    await expect(card.getByRole("textbox")).toHaveCount(0);
    await fs.writeFile(path.join(root, "release-project"), "ok");
    const consumed = await awaitFact(
      (f) => f.some((x) => x.kind === "project_amendment_consumed"),
      "original native project reads revised goal",
      40_000,
    );
    expect(consumed.filter((x) => x.kind === "project_open")).toHaveLength(1);
    expect(consumed.filter((x) => x.kind === "project_amendment_consumed")).toHaveLength(1);
    expect(consumed.find((x) => x.kind === "project_amendment_consumed")?.thread).toBe(
      consumed.find((x) => x.kind === "project_native_started")?.thread,
    );
    const op = new DatabaseSync(path.join(profile, "mori-personal.sqlite"), { readOnly: true });
    const work = op.prepare("SELECT title,spec_revision,objective,topic_business_state FROM assistant_work_items");
    await expect.poll(() => work.all()[0]?.topic_business_state, { timeout: 10000 }).toBe("awaiting_review");
    const rows = work.all();
    op.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.spec_revision).toBe(2);
    expect(rows[0]!.objective).toBe("同时核对英文提示");
    const db = new DatabaseSync(path.join(profile, "eco-coding.sqlite"), { readOnly: true });
    // Independent durable proof: exact originally accepted message -> real native dispatch -> final
    // native answer. Nearby run/turn ordering, harness logs and a changed card alone are insufficient.
    const linked = db.prepare(`SELECT e.conversation_id,e.run_id,input.body AS requested,answer.body AS response
      FROM conversation_events_v2 e
      JOIN conversation_messages_v2 input ON input.conversation_id=e.conversation_id AND input.message_id=e.message_id
      JOIN conversation_runs_v2 r ON r.conversation_id=e.conversation_id AND r.run_id=e.run_id
      JOIN conversation_messages_v2 answer ON answer.conversation_id=r.conversation_id AND answer.run_id=r.run_id
      WHERE e.type='run.input_appended' AND json_extract(e.payload_json,'$.reason')='native.dispatch.input'
        AND json_extract(e.payload_json,'$.messageId')=e.message_id AND r.status='completed'
        AND input.role='user' AND input.is_deleted=0 AND input.body IN (?,?)
        AND answer.role='assistant' AND answer.channel='answer' AND answer.status='final' AND answer.is_deleted=0
      ORDER BY e.seq`).all("原项目样例：核对当前本地提示", "同时核对英文提示");
    expect(linked).toHaveLength(2);
    expect(new Set(linked.map(x => x.conversation_id)).size).toBe(1);
    expect(new Set(linked.map(x => x.run_id)).size).toBe(2);
    const nativeResults=linked.map(({requested,response})=>({requested,response}));
    expect(nativeResults).toEqual([
      {requested:"原项目样例：核对当前本地提示",response:"已核对原来要求的本地提示。"},
      {requested:"同时核对英文提示",response:"英文提示已一并核对。"},
    ]);
    const messages = db
      .prepare("SELECT meta_kind,status,COUNT(*) AS count FROM session_messages GROUP BY meta_kind,status")
      .all();
    db.close();
    expect(
      messages.filter((x) => x.meta_kind === "endpoint.append").reduce((n, x) => n + Number(x.count), 0),
    ).toBe(1);
    await page.screenshot({ path: path.join(root, "project-original-updated.png") });
    await page.getByRole("button",{name:"Mori",exact:true}).click();
    const sidebar=page.locator(".mori-codex-sidebar");
    if(!await sidebar.isVisible())await page.getByRole("button",{name:"打开工作区卡片"}).click();
    await sidebar.getByRole("tab",{name:"活动",exact:true}).click();
    await sidebar.getByRole("button",{name:/样例项目/}).click({timeout:20000});
    const linkedView=await page.evaluate(()=>window.eco!.moriAssistantTopicSidebar("personal"));
    const projectTopic=linkedView.topics.find(t=>t.title==="样例项目");
    expect(projectTopic?.sessions.map(s=>s.kind)).toEqual(["project"]);
    const linkedProject=sidebar.getByRole("button",{name:/核对提示.*项目会话/});
    await expect(linkedProject).toBeVisible();
    await page.screenshot({path:path.join(root,"topic-sidebar-project.png")});
    const mainBefore=await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"));
    await linkedProject.click();
    const linkedDialog=page.locator("dialog.mori-topic-history-dialog[open]");
    await expect(linkedDialog).toBeVisible();
    expect((await page.evaluate(()=>window.eco!.moriAssistantSnapshot(undefined,false,"personal"))).currentThreadId).toBe(mainBefore.currentThreadId);
    await expect(linkedDialog.getByRole("button",{name:"打开项目会话",exact:true})).toBeVisible();
    await linkedDialog.getByRole("button",{name:"打开项目会话",exact:true}).click();
    await expect(page.locator(".ma-project-goal").getByRole("button",{name:/修改所属事项目标.*核对提示/})).toBeVisible({timeout:20000});
    await fs.writeFile(
      path.join(root, "project-reconciliation.json"),
      JSON.stringify({ rows, messages, nativeResults }, null, 2),
    );
    console.log(
      "PASS real user composer → topic → native original project; goal edited in project UI, same logical version & one native follow-up.",
    );
    return;
  }
  await send("一起研究 Codex、Claude 和 Pi 的命令行工具。三个目标分别推进，完成后我再验收。");
  const initial = await awaitFact(
    (f) => new Set(f.filter((x) => x.kind === "worker_started").map((x) => x.worker)).size === 3,
    "three independent native turns",
    60_000,
  );
  const threadId = await page.evaluate(
    async () => (await window.eco.moriAssistantSnapshot(undefined, false, "personal")).currentThreadId,
  );
  expect(threadId).toBeTruthy();
  const workerFacts = initial.filter((x) => x.kind === "worker_started");
  expect(new Set(workerFacts.map((x) => x.thread)).size).toBe(3);
  const bodyTurn = initial.find((x) => x.kind === "turn_start" && x.text?.startsWith("一起研究 Codex"));
  const bodyBinding = initial.find((x) => x.kind === "thread" && x.thread === bodyTurn?.thread);
  expect(bodyBinding?.model).toBe("topic-fixture-candidate");
  expect(bodyBinding?.modelProvider).toBe("eco_mori-topic-fixture");
  expect(bodyTurn?.effort).toBe("high");
  for (const worker of workerFacts) {
    expect(worker.thread).not.toBe(bodyBinding!.thread);
    expect(worker.model).toBe(bodyBinding!.model);
    expect(worker.provider).toBe(bodyBinding!.modelProvider);
    expect(initial.find((x) => x.kind === "turn_start" && x.thread === worker.thread)?.effort).toBe(
      bodyTurn!.effort,
    );
  }
  const panel = page.locator(".ma-panel"),
    toggle = panel.getByRole("button", { name: /话题与事项/ });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(
    panel.getByRole("region", { name: "命令行工具调研" }).locator('article[data-stage="running"]'),
  ).toHaveCount(3, { timeout: 12_000 });
  await page.screenshot({ path: path.join(root, "native-three-running.png") });
  if(modelComposer){
    const lockedHarness=page.getByRole("button",{name:"Harness",exact:true});
    await expect(lockedHarness).toBeDisabled();
    await expect(page.getByRole("listbox",{name:"Harness",exact:true})).toHaveCount(0);
  }
  await send("Codex 那项请补充 CLI Dot 的说明，Claude 和 Pi 的目标不变。");
  const amended = await awaitFact(
    (f) =>
      f.some((x) => x.kind === "steer_consumed" && x.worker === "Codex") &&
      f.some((x) => x.kind === "followup_receipt"),
    "real Codex steer and native consumption",
    40_000,
  );
  const steer = amended.filter((x) => x.kind === "steer_consumed");
  expect(steer).toHaveLength(1);
  expect(steer[0]!.thread).toBe(workerFacts.find((x) => x.worker === "Codex")!.thread);
  expect(steer[0]!.turn).toBe(workerFacts.find((x) => x.worker === "Codex")!.turn);
  expect(steer[0]!.text).toContain("CLI Dot");
  const pi = panel.getByRole("article").filter({ hasText: "Pi 命令行调研" });
  await pi.getByRole("button", { name: /Pi 命令行调研/ }).click();
  await pi.getByRole("button", { name: "停止本次工作", exact: true }).click();
  await pi.getByRole("button", { name: "确认", exact: true }).click();
  const interrupted = await awaitFact(
    (f) => f.some((x) => x.kind === "interrupted" && x.worker === "Pi"),
    "Pi native interrupt",
    12_000,
  );
  const nativePi = interrupted.find((x) => x.kind === "interrupted" && x.worker === "Pi")!;
  expect(nativePi.thread).toBe(workerFacts.find((x) => x.worker === "Pi")!.thread);
  expect(nativePi.turn).toBe(workerFacts.find((x) => x.worker === "Pi")!.turn);
  // This fixture actually confirms the terminal for the exact native turn, not just the RPC acknowledgement.
  await expect(pi).toHaveAttribute("data-stage", "stopped", { timeout: 15_000 });
  await fs.writeFile(path.join(root, "release-Claude"), "ok");
  await fs.writeFile(path.join(root, "release-Codex"), "ok");
  await awaitFact(
    (f) =>
      f.some((x) => x.kind === "completed" && x.worker === "Codex") &&
      f.some((x) => x.kind === "completed" && x.worker === "Claude"),
    "both native completions",
    30_000,
  );
  // No extra artificial user command. The existing worker result callbacks
  // deliberately omit review; the durable internal wake must supply exact evidence
  // to Main's real native MCP turn and itself produce the two business decisions.
  const reviews=await awaitFact((f)=>f.filter(x=>x.kind==="internal_review_accepted").length>=2,
    "automatic scoped Main business review",50000);
  expect(reviews.filter(x=>x.kind==="internal_review_accepted").map(x=>[x.worker,x.value]).sort()).toEqual([["Claude","1"],["Codex","2"]]);
  await expect(panel.locator('article[data-stage="done"]')).toHaveCount(2, { timeout: 45_000 });
  await expect(panel.locator("article")).toHaveCount(3);
  const labels = await panel.innerText();
  const chat = await page.locator(".mori-messages").innerText();
  await fs.writeFile(path.join(root, "native-chat-visible.txt"), chat);
  // Normal conversation and the cards must not display orchestration prompts, raw tool commands, or IDs.
  for (const visible of [labels, chat])
    expect(visible).not.toMatch(
      /\b[SW]-[a-f\d]{3,}\b|\b(?:wi|topic|scope|lease|smsg)_[a-f\d-]{8,}\b|分身|本体验收|已绑定执行会话的事件|当前授权话题与事项候选|topic-fixture-candidate|mori_(?:topic_|start_subtask)/i,
    );
  await page.screenshot({ path: path.join(root, "native-real-reviews.png") });
  const op = new DatabaseSync(path.join(profile, "mori-personal.sqlite"), { readOnly: true });
  const items = op
    .prepare("SELECT title,spec_revision,topic_business_state FROM assistant_work_items ORDER BY title")
    .all();
  expect(items).toHaveLength(3);
  expect(
    items
      .filter((i) => i.topic_business_state === "accepted")
      .map((i) => i.title)
      .sort(),
  ).toEqual(["Claude 命令行调研", "Codex 命令行调研"]);
  for (const i of items) expect(i.spec_revision).toBe(i.title === "Codex 命令行调研" ? 2 : 1);
  const inbox = op
    .prepare("SELECT state,COUNT(*) AS count FROM assistant_inbox WHERE platform='desktop' GROUP BY state")
    .all();
  expect(inbox.map((x) => [x.state, x.count])).toEqual([["consumed", 2]]);
  const execution = op
    .prepare(`SELECT w.title, e.topic_spec_revision AS revision, e.topic_execution_state AS state,
    CASE WHEN e.topic_spec_revision=w.spec_revision AND NOT EXISTS(SELECT 1 FROM assistant_executions next WHERE next.item_id=e.item_id AND next.topic_supersedes_execution_key=e.execution_key) THEN 1 ELSE 0 END AS current
    FROM assistant_executions e JOIN assistant_work_items w ON w.id=e.item_id ORDER BY w.title,e.topic_spec_revision`)
    .all();
  const current = execution.filter((x) => x.current === 1);
  expect(current.filter((x) => x.state === "succeeded").map((x) => x.title)).toEqual([
    "Claude 命令行调研",
    "Codex 命令行调研",
  ]);
  expect(current.filter((x) => x.state === "cancelled").map((x) => x.title)).toEqual(["Pi 命令行调研"]);
  const subscription = op
    .prepare("SELECT item_id,address_json FROM assistant_reply_subscriptions WHERE status='active'")
    .all();
  expect(new Set(subscription.map((x) => x.item_id)).size).toBe(3);
  for (const sub of subscription)
    expect(JSON.parse(String(sub.address_json))).toEqual({
      platform: "desktop",
      channelId: "personal",
      threadKey: threadId,
      chatId: threadId,
    });
  op.close();
  const db = new DatabaseSync(path.join(profile, "eco-coding.sqlite"), { readOnly: true });
  // An accepted work review is independent of the body's asynchronous result delivery.
  // Wait for all three actual consumed receipts rather than reading between durable queue
  // admission and native body completion.
  await expect.poll(()=>Number(db.prepare("SELECT count(*) AS n FROM session_messages WHERE meta_kind='endpoint.result' AND status='consumed' AND json_extract(endpoint_request,'$.payload.mainReviewActionId') IS NULL").get()?.n),
    {timeout:25000}).toBe(3);
  await expect.poll(()=>Number(db.prepare("SELECT count(*) AS n FROM session_messages WHERE meta_kind='endpoint.result' AND status='consumed' AND json_extract(endpoint_request,'$.payload.mainReviewActionId') IS NOT NULL").get()?.n),
    {timeout:25000}).toBe(2);
  const messages = db
    .prepare(
      "SELECT meta_kind,status,COUNT(*) AS count FROM session_messages GROUP BY meta_kind,status ORDER BY meta_kind,status",
    )
    .all();
  db.close();
  const count = (kind: string, ...states: string[]) =>
    messages
      .filter((x) => x.meta_kind === "endpoint." + kind && states.includes(String(x.status)))
      .reduce((sum, x) => sum + Number(x.count), 0);
  expect(count("start", "accepted", "consumed")).toBe(3);
  expect(count("append", "consumed")).toBe(1);
  expect(count("cancel", "stopped")).toBe(1);
  expect(count("result", "consumed")).toBe(5);
  await fs.writeFile(
    path.join(root, "native-reconciliation.json"),
    JSON.stringify(
      { items, inbox, execution, messages, stopStage: "stopped", originalSubscriptions: subscription.length },
      null,
      2,
    ),
  );
  console.log(
    "PASS real composer → desktop IPC → assistant inbox + scoped MCP → shared bus → 3 native fixture turns, one revised/consumed, one real native interrupt, two independently and automatically reviewed without extra user input; confirmed terminal UI: stopped.",
  );
}
