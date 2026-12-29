import { DatabaseSync } from "node:sqlite";
import { startEcoGateway } from "@eco/gateway";
import type { ChatApiCompat } from "../../src/shared/api-compat";
import { ProviderStore } from "../../src/main/provider-store";
import { createEcoSdkBridgeHandler } from "../../src/main/eco-sdk-bridge";
import { prepareClaudeBridgeMessagesRequest,prepareGatewayBindingForwardRequest } from "../../src/main/anthropic-proxy";
import { resolveCandidateModelRequestRoute } from "../../src/main/candidate-model-request-route";
import { createAssistantSdkBindingFactory } from "../../src/main/mori-assistant-sdk-binding";
import { testProviderCodec } from "./provider-secret-codec";

/** Real local SDK bridge and embedded Gateway. Only upstream is a test server. */
export async function createMoriSdkTestBridge(upstreamBase:string,apiCompat:ChatApiCompat,providerId="custom",model="custom-model"){
  const db=new DatabaseSync(":memory:");
  const store=new ProviderStore(db,testProviderCodec);store.initialize();
  const provider=store.saveProvider({id:providerId,name:"Test provider",baseUrl:upstreamBase,version:"v1",
    apiCompat,apiKey:"test-upstream-secret",defaultModel:model,enabled:true});
  const candidate=store.saveCandidateModel({providerId:provider.id,modelId:model});
  const gateway=await startEcoGateway({host:"127.0.0.1",port:0,providers:[]},{embedded:true,onLog:()=>{}});
  const handler=createEcoSdkBridgeHandler({gateway,onLog:()=>{},resolveCandidateModel:id=>resolveCandidateModelRequestRoute(store,id),
    prepareClaudeMessages:({model:requestedModel,...input})=>prepareClaudeBridgeMessagesRequest({...input,requestedModel}),
    prepareGatewayBindingForward:({model:requestedModel,...input})=>prepareGatewayBindingForwardRequest({...input,requestedModel})});
  const server=Bun.serve({hostname:"127.0.0.1",port:0,fetch:handler});
  return {store,provider,candidate,handler,server,route:{providerId,apiCompat,gatewayBaseUrl:server.url.origin+"/v1",
    candidateModelIds:{[model]:candidate.id,[candidate.id]:candidate.id},
    openSdkBinding:createAssistantSdkBindingFactory(store,providerId,server.url.origin)},
    close(){server.stop(true);gateway.stop();db.close();}};
}
