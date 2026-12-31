import {expect,type Page,type ElectronApplication} from "@playwright/test";
import {createServer as createHttpServer} from "node:http";
import {createServer as createHttpsServer} from "node:https";
import {connect} from "node:net";
import {spawnSync} from "node:child_process";
import {X509Certificate} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** Real full-app Chromium account browser + native OAuth process. The
 * synthetic origin is reachable only through a loopback CONNECT proxy;
 * no real provider, credentials, network, or browser login is involved. */
export async function runCodexLoginProxyScenario(page:Page,app:ElectronApplication,root:string){
  if(!/^\/private\/tmp\/mori-topic-ui-dev-/.test(root))throw Error("Not an isolated fixture");
  const key=path.join(root,"proxy-fixture.key"),cert=path.join(root,"proxy-fixture.crt");
  const generated=spawnSync("/usr/bin/openssl",["req","-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=oauth-proxy-fixture.invalid"],{stdio:"ignore"});
  if(generated.status!==0)throw Error("TLS fixture creation failed");
  const pem=await fs.readFile(cert,"utf8");
  await app.evaluate(({app},expected)=>{
    const {X509Certificate}=require("node:crypto");
    app.on("certificate-error",(event,_contents,url,_error,certificate,callback)=>{
      // Only this synthetic, unresolvable fixture host and the exact generated certificate.
      if(new URL(url).hostname!=="oauth-proxy-fixture.invalid")return;
      event.preventDefault();
      let valid=false;try{valid=new X509Certificate(certificate.data).fingerprint256===expected;}catch{}
      callback(valid);
    });
  },new X509Certificate(pem).fingerprint256);
  let originRequests=0;
  const origin=createHttpsServer({key:await fs.readFile(key),cert:pem},(req,res)=>{
    const url=new URL(req.url??"/","https://oauth-proxy-fixture.invalid");
    if(url.pathname!=="/oauth/authorize"){res.writeHead(404);res.end();return;}
    const callback=new URL(url.searchParams.get("redirect_uri")??"");
    if(callback.hostname!=="127.0.0.1"||callback.pathname!=="/auth/callback"){res.writeHead(400);res.end();return;}
    callback.searchParams.set("state",url.searchParams.get("state")??"");callback.searchParams.set("code","isolated-ok");
    originRequests++;
    res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
    res.end(`<html><body><h1>Isolated OAuth test</h1><button id="authorize">Authorize fixture</button><script>document.getElementById('authorize').onclick=()=>location.href=${JSON.stringify(callback.href)}</script></body></html>`);
  });
  await new Promise<void>((resolve,reject)=>origin.once("error",reject).listen(0,"127.0.0.1",resolve));origin.unref();
  const originAddress=origin.address();if(!originAddress||typeof originAddress==="string")throw Error("Missing origin port");
  const proxy=async()=>{
    const facts={authorizationTunnels:0,nativeExchanges:0,otherRequests:0};
    const server=createHttpServer((req,res)=>{
      if(req.method==="POST"&&req.url==="http://oauth-proxy-fixture.invalid/token"){facts.nativeExchanges++;res.writeHead(204);res.end();}
      else{facts.otherRequests++;res.writeHead(502);res.end();}
    });
    server.on("connect",(req,socket,head)=>{
      if(req.url!=="oauth-proxy-fixture.invalid:443"){facts.otherRequests++;socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");return;}
      facts.authorizationTunnels++;
      const target=connect(originAddress.port,"127.0.0.1",()=>{socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");if(head.length)target.write(head);target.pipe(socket);socket.pipe(target);});
      socket.on("error",()=>target.destroy());target.on("error",()=>socket.destroy());
    });
    await new Promise<void>((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));server.unref();
    const address=server.address();if(!address||typeof address==="string")throw Error("Missing proxy port");
    return {url:`http://127.0.0.1:${address.port}`,facts,close:()=>{server.closeAllConnections();server.close();}};
  };
  const first=await proxy(),second=await proxy();
  try{
    await app.evaluate(({app})=>{const seen:string[]=[];(globalThis as any).__codexProxyFixtureWindowRoutes=seen;
      app.on("browser-window-created",(_event,window)=>{window.webContents.on("did-start-navigation",(_ev,url)=>{try{seen.push(new URL(url).pathname);}catch{}});});});
    const software=page.locator(".first-run-screen");await expect(software).toBeVisible({timeout:30000});
    const card=(name:string)=>software.locator(".first-run-access-card").filter({has:page.getByText(name,{exact:true})});
    await software.getByRole("button",{name:"开始使用",exact:true}).click();
    await card("已有账号订阅").click();await card("Codex").click();await card("在 Mori 内登录").click();await card("使用 Mori 浏览器").click();
    const panel=software.locator(".first-run-connection-panel");
    const input=panel.getByLabel(/代理.*可选|代理（可选）/);await expect(input).toBeVisible();await input.fill(first.url);
    await panel.getByRole("button",{name:"开始授权",exact:true}).click();
    // The real account browser connects HTTPS through this local proxy. The
    // actual browser window exists and the optional helper window never opens.
    await expect.poll(()=>originRequests,{timeout:35000}).toBe(1);
    expect(first.facts.authorizationTunnels).toBeGreaterThan(0);expect(second.facts.authorizationTunnels).toBe(0);
    const browser=await app.evaluate(({BrowserWindow,webContents})=>{
      const guest=webContents.getAllWebContents().find(w=>!w.isDestroyed()&&w.getURL().startsWith("https://oauth-proxy-fixture.invalid/oauth/authorize"));
      const paths=BrowserWindow.getAllWindows().map(w=>{try{return new URL(w.webContents.getURL()).pathname;}catch{return "";}});
      return {guest:!!guest,windows:paths.length,helper:paths.some(x=>x.includes("codex-account-assistant.html")),historicalHelper:(globalThis as any).__codexProxyFixtureWindowRoutes.some((x:string)=>x.includes("codex-account-assistant.html"))};
    });
    expect(browser.guest).toBe(true);expect(browser.windows).toBeGreaterThan(1);expect(browser.helper).toBe(false);expect(browser.historicalHelper).toBe(false);
    await app.evaluate(async({webContents})=>{const guest=webContents.getAllWebContents().find(w=>!w.isDestroyed()&&w.getURL().startsWith("https://oauth-proxy-fixture.invalid/oauth/authorize"));if(!guest)throw Error("Missing actual authorization guest");await guest.executeJavaScript("document.getElementById('authorize').click();true");});
    await expect(panel.getByRole("heading",{name:"给这个账号一个名称，方便你后续认出它",exact:true})).toBeVisible({timeout:20000});
    expect(first.facts.nativeExchanges).toBe(1);expect(second.facts.nativeExchanges).toBe(0);
    const before=await page.evaluate(async()=>{const all=await window.eco!.openAIAccountsList();return {count:all.length,id:all[0]?.id,logged:all[0]?.isLoggedIn};});expect(before.count).toBe(1);expect(before.logged).toBe(true);
    await panel.getByRole("textbox",{name:"账号名称",exact:true}).fill("隔离内置授权账号");await panel.getByRole("button",{name:"保存",exact:true}).click();
    await expect(software.locator(".first-run-harness-list")).toBeVisible({timeout:20000});
    expect(await page.evaluate(async({id,url})=>{const fact=await window.eco!.openAIAccountsGetDetails(id!);return fact.proxyMode==="manual"&&fact.proxyUrl===url;},{id:before.id,url:first.url})).toBe(true);
    // A second account uses a distinct proxy in the external-link path; no
    // Chromium authorization browser is opened. The actual loopback callback
    // must trigger only the second account's native token request.
    await software.getByRole("button",{name:"添加账号",exact:true}).click();await card("已有账号订阅").click();await card("Codex").click();await card("在自己的浏览器上授权").click();
    await panel.getByLabel(/代理.*可选|代理（可选）/).fill(second.url);await panel.getByRole("button",{name:"生成授权链接",exact:true}).click();
    const link=panel.getByLabel(/授权链接/).first();await expect(link).toHaveValue(/^https:\/\/oauth-proxy-fixture.invalid\//,{timeout:20000});
    const auth=new URL(await link.inputValue()),callback=new URL(auth.searchParams.get("redirect_uri")!);callback.searchParams.set("state",auth.searchParams.get("state")!);callback.searchParams.set("code","isolated-ok");
    await panel.getByLabel(/授权回调地址/).fill(callback.href);await panel.getByRole("button",{name:"提交授权码",exact:true}).click();
    await expect(panel.getByRole("heading",{name:"给这个账号一个名称，方便你后续认出它",exact:true})).toBeVisible({timeout:20000});
    await panel.getByRole("textbox",{name:"账号名称",exact:true}).fill("隔离外部授权账号");await panel.getByRole("button",{name:"保存",exact:true}).click();await expect(software.locator(".first-run-harness-list")).toBeVisible({timeout:20000});
    expect(first.facts.nativeExchanges).toBe(1);expect(second.facts.nativeExchanges).toBe(1);expect(second.facts.authorizationTunnels).toBe(0);expect(originRequests).toBe(1);
    const preserved=await page.evaluate(async({first,second,original})=>{const list=await window.eco!.openAIAccountsList();const a=list.find(x=>x.id===original),b=list.find(x=>x.id!==original);if(!a||!b)return false;const details=await Promise.all([window.eco!.openAIAccountsGetDetails(a.id),window.eco!.openAIAccountsGetDetails(b.id)]);return list.length===2&&a.isLoggedIn&&b.isLoggedIn&&details[0].proxyUrl===first&&details[1].proxyUrl===second;},{first:first.url,second:second.url,original:before.id});
    expect(preserved).toBe(true);
    await fs.writeFile(path.join(root,"codex-login-proxy-reconciliation.json"),JSON.stringify({actualChromiumAuthorization:true,actualLocalProxyNativeExchange:true,builtinHelperNotOpened:true,externalBrowserNotOpened:true,distinctAccountsAndRoutes:preserved,first:{authorizationTunnels:first.facts.authorizationTunnels,nativeExchanges:first.facts.nativeExchanges},second:{authorizationTunnels:second.facts.authorizationTunnels,nativeExchanges:second.facts.nativeExchanges},originRequests},null,2));
    console.log("PASS actual account browser and native OAuth requests use distinct isolated account proxies; no optional helper or external browser opened.");
  }finally{first.close();second.close();origin.closeAllConnections();origin.close();}
}
