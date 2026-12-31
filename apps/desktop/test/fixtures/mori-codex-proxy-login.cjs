#!/usr/bin/env node
// Isolated synthetic native OAuth server. Its token hop performs an actual
// HTTP proxy request; success requires the local fixture proxy's response.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),readline=require('node:readline'),crypto=require('node:crypto');
if(process.argv.includes('--version')){console.log('codex-cli 0.0.0-isolated-proxy');process.exit(0);}
if(process.argv[2]!=='app-server')process.exit(9);
const send=value=>process.stdout.write(JSON.stringify(value)+'\n');
const loginId=crypto.randomUUID(),state=crypto.randomUUID();
let server,finishing=false;
function exchange(){
  const proxy=new URL(process.env.HTTPS_PROXY);
  if(proxy.protocol!=='http:'||proxy.hostname!=='127.0.0.1')throw Error('Fixture requires its loopback HTTP proxy.');
  return new Promise((resolve,reject)=>{
    const request=http.request({hostname:proxy.hostname,port:proxy.port,method:'POST',path:'http://oauth-proxy-fixture.invalid/token',headers:{Host:'oauth-proxy-fixture.invalid','Content-Length':'0'}},res=>{
      res.resume();res.once('end',()=>res.statusCode===204?resolve():reject(Error('Fixture proxy rejected exchange.')));
    });request.on('error',reject);request.end();
  });
}
async function finish(){
  if(finishing)return;finishing=true;
  try{
    await exchange();
    const token='fixture.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,'https://api.openai.com/auth':{chatgpt_account_id:'isolated-proxy-fixture',chatgpt_plan_type:'plus'}})).toString('base64url')+'.fixture';
    fs.writeFileSync(path.join(process.env.CODEX_HOME,'auth.json'),JSON.stringify({auth_mode:'chatgpt',last_refresh:new Date().toISOString(),tokens:{access_token:token,id_token:token,refresh_token:'isolated-fixture',account_id:'isolated-proxy-fixture'}}),{mode:0o600});
    send({method:'account/login/completed',params:{loginId,success:true,error:null}});
  }catch{send({method:'account/login/completed',params:{loginId,success:false,error:'Fixture proxy exchange failed.'}});}
}
readline.createInterface({input:process.stdin}).on('line',line=>{
  const request=JSON.parse(line);
  if(request.method==='initialize'){send({id:request.id,result:{}});return;}
  if(request.method!=='account/login/start')return;
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname!=='/auth/callback'||url.searchParams.get('state')!==state||url.searchParams.get('code')!=='isolated-ok'){res.writeHead(400);res.end('invalid fixture callback');return;}
    res.writeHead(200);res.end('isolated callback');setTimeout(()=>void finish(),80);
  });
  server.listen(0,'127.0.0.1',()=>{
    const redirect='http://127.0.0.1:'+server.address().port+'/auth/callback';
    const url=new URL('https://oauth-proxy-fixture.invalid/oauth/authorize');url.searchParams.set('client_id','isolated-fixture');url.searchParams.set('redirect_uri',redirect);url.searchParams.set('state',state);
    send({id:request.id,result:{type:'chatgpt',loginId,authUrl:url.href}});
  });
});
