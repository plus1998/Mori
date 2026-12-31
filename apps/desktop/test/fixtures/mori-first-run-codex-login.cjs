#!/usr/bin/env node
// Disposable synthetic native Codex protocol. The desktop's real account
// service starts/cancels it, issues its authorization URL, validates the
// callback and writes credentials. No WAN/browser or genuine token is used.
const fs=require("node:fs"),path=require("node:path"),http=require("node:http"),readline=require("node:readline"),crypto=require("node:crypto");
if(process.argv.includes("--version")){console.log("codex-cli 0.0.0-isolated");process.exit(0);}
if(process.argv[2]!=="app-server")process.exit(9);
const send=value=>process.stdout.write(JSON.stringify(value)+"\n");
const loginId=crypto.randomUUID(),state=crypto.randomUUID();
let server,finished=false;
function finish(){
  if(finished)return;finished=true;
  const token="fixture."+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,"https://api.openai.com/auth":{chatgpt_account_id:"isolated-onboarding-fixture",chatgpt_plan_type:"plus"}})).toString("base64url")+".fixture";
  fs.writeFileSync(path.join(process.env.CODEX_HOME,"auth.json"),JSON.stringify({auth_mode:"chatgpt",last_refresh:new Date().toISOString(),tokens:{access_token:token,id_token:token,refresh_token:"isolated-fixture",account_id:"isolated-onboarding-fixture"}}),{mode:0o600});
  send({method:"account/login/completed",params:{loginId,success:true,error:null}});
}
readline.createInterface({input:process.stdin}).on("line",line=>{
  const request=JSON.parse(line);
  if(request.method==="initialize"){send({id:request.id,result:{}});return;}
  if(request.method!=="account/login/start")return;
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,"http://127.0.0.1");
    if(url.pathname!=="/auth/callback"||url.searchParams.get("state")!==state||url.searchParams.get("code")!=="isolated-ok"){res.writeHead(400);res.end("invalid fixture callback");return;}
    res.writeHead(200);res.end("isolated callback");
    setTimeout(finish,80);
  });
  server.listen(0,"127.0.0.1",()=>{
    const redirect="http://127.0.0.1:"+server.address().port+"/auth/callback";
    const url=new URL("https://auth.openai.com/oauth/authorize");url.searchParams.set("client_id","isolated-fixture");url.searchParams.set("redirect_uri",redirect);url.searchParams.set("state",state);
    send({id:request.id,result:{type:"chatgpt",loginId,authUrl:url.href}});
  });
});
