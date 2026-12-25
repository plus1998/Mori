import { expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnColleagueAcp } from "../src/main/colleague-acp-sandbox";
import { AssistantAcpSession } from "../src/main/mori-assistant-acp";
import { DEFAULT_MORI_ASSISTANT_SETTINGS as settings } from "../src/shared/mori-assistant";

const macTest = test.skipIf(process.platform !== "darwin");

macTest("两种 ACP 进程均无法读取、覆盖目录外文件或执行 shell", async () => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), "mori-probe-"));
  const secret = path.join(root, "private");
  try {
    await writeFile(secret, "private");
    for (const grok of [false, true]) {
      const home = await mkdtemp(path.join(root, "isolated-"));
      const child = spawnColleagueAcp(home, grok, Bun.which("node")!, ["-e", `
        const fs = require("node:fs");
        const file = process.argv[1];
        const blocked = fn => { try { fn(); return false } catch(e) { return e.code === "EPERM"; } };
        fs.writeFileSync("allowed", "ok");
        fs.symlinkSync(file, "link");
        console.log(JSON.stringify([fs.readFileSync("allowed","utf8"), blocked(()=>fs.readFileSync(file)),
          blocked(()=>fs.readFileSync("link")), blocked(()=>fs.writeFileSync(file,"changed")),
          blocked(()=>require("node:child_process").execFileSync("/bin/sh",["-c","true"])),
          !process.env.OWNER_SECRET]));
      `, secret], { cwd: home, stdio: "pipe", env: { OWNER_SECRET: "secret" } });
      let output = "";
      child.stdout!.on("data", chunk => { output += chunk; });
      const code = await new Promise(resolve => child.once("close", resolve));
      expect(code).toBe(0);
      expect(JSON.parse(output)).toEqual(["ok", true, true, true, true, true]);
      expect(await readFile(secret, "utf8")).toBe("private");
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

macTest("受限 ACP 回答能力问题，拒绝原生权限与宿主代读，清理临时账号目录", async () => {
  let home = "";
  let answer = "";
  const session = new AssistantAcpSession({
    cwd: tmpdir(), restricted: { instructions: "仅限本群", verify() {} },
    tools: [], callTool: async () => {}, onActivity() {},
    onText(_id, text, final) { if (final) answer = text; },
  }, { accountId: "test", loginGeneration: "1", model: "model" }, {
    validate: async () => {},
    launch: async (_, dir) => {
      home = dir!;
      return { executable: Bun.which("node")!, env: {}, verifyStorage: async () => {}, args: ["-e", `
        const send = data => console.log(JSON.stringify({jsonrpc:"2.0",...data}));
        const sessionId = "test";
        let prompt;
        require("node:readline").createInterface({input:process.stdin}).on("line", line => {
          const {method,id,params,result,error}=JSON.parse(line);
          if(method==="initialize") send({id,result:{protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true}},authMethods:[]}});
          if(method==="session/new") send({id,result:{sessionId,configOptions:[
            {id:"model",category:"model",type:"select",currentValue:"model",options:[{value:"model",name:"Model"}]}]}});
          if(method==="session/prompt") {
            prompt=id;
            if(!JSON.stringify(params).includes("你能干啥活") || JSON.stringify(params).includes("OWNER_SECRET")) process.exit(1);
            send({id:"permission",method:"session/request_permission",params:{sessionId,toolCall:{toolCallId:"read",kind:"read"},
              options:[{kind:"allow_once",optionId:"yes"}]}});
          }
          if(id==="permission") {
            if(result.outcome.outcome!=="cancelled") process.exit(2);
            require("node:fs").writeFileSync("probe","data");
            send({id:"read",method:"fs/read_text_file",params:{sessionId,path:process.cwd()+"/probe"}});
          }
          if(id==="read") {
            if(!error) process.exit(3);
            send({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"可以回答问题"}}}});
            send({id:prompt,result:{stopReason:"end_turn"}});
          }
        });
      `] };
    },
  }, () => {});
  try {
    await session.openThread({ ...settings, instructions: "OWNER_SECRET" });
    await session.send("你能干啥活", settings, "desktop");
    expect(answer).toBe("可以回答问题");
  } finally {
    await session.close();
  }
  expect(home).toBeTruthy();
  await expect(realpath(home)).rejects.toThrow("ENOENT");
});
