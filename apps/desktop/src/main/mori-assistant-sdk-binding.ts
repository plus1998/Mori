import type { ChatApiCompat } from "../shared/api-compat";
import { isChatApiCompat } from "../shared/api-compat";
import type { ThinkingEffort } from "../shared/ipc";
import type { ProviderStore, ProviderConfigSecret } from "./provider-store";
import { permittedChatCandidates, uniqueLegacyCandidate } from "./candidate-model-defaults";
import { resolveCandidateModelRequestRoute, type CandidateModelRequestRoute } from "./candidate-model-request-route";
import { projectSubagentEndpointFingerprint } from "./project-subagent-runtime";
import { registerAnthropicModelBinding, runtimeRouteToProxyRoute } from "./anthropic-proxy";

export interface AssistantSdkGatewayBinding {
  apiKey:string;
  bindingId:string;
  baseUrl:string;
  aliasModelId:string;
  apiCompat:ChatApiCompat;
  close():Promise<void>;
}

export interface AssistantSdkBindingRequest {
  model:string;
  agent:"pi"|"claude";
  thinkingEffort?:ThinkingEffort;
  threadId?:string;
  verify():void;
  active():boolean;
}
export type AssistantSdkBindingFactory=(request:AssistantSdkBindingRequest)=>Promise<AssistantSdkGatewayBinding>;
type ProviderReader=Pick<ProviderStore,"getProvider"|"getProviderWithSecret"|"listCandidateModels"|"getCandidateModel">;

type Selected ={
  provider:ProviderConfigSecret;
  modelId:string;
  apiCompat:ChatApiCompat;
  candidate?:CandidateModelRequestRoute;
};
function selectRoute(store:ProviderReader,providerId:string,selection:string):Selected{
  const provider=store.getProvider(providerId);
  if(!provider?.enabled||provider.credentialError||providerId==="openai")
    throw new Error("助理的自定义服务商已失效。");
  const all=store.listCandidateModels(providerId);
  const chosen=all.find(c=>c.id===selection)??uniqueLegacyCandidate(all,selection);
  if(chosen){
    if(!permittedChatCandidates(provider,[chosen]).length)throw new Error("助理的候选模型不再允许对话。");
    const candidate=resolveCandidateModelRequestRoute(store,chosen.id);
    if(candidate.provider.id!==providerId||!isChatApiCompat(candidate.provider.apiCompat))
      throw new Error("助理的候选端点与服务商不一致。");
    return {provider:candidate.provider,modelId:candidate.candidate.modelId,apiCompat:candidate.provider.apiCompat,candidate};
  }
  if(all.length||selection!==provider.defaultModel||!isChatApiCompat(provider.apiCompat))
    throw new Error("助理的模型已移除或端点不明确，请重新选择。");
  const secret=store.getProviderWithSecret(providerId);
  if(!secret?.enabled||secret.credentialError||!isChatApiCompat(secret.apiCompat))
    throw new Error("助理服务商凭据已失效。");
  return {provider:secret,modelId:selection,apiCompat:secret.apiCompat};
}

function sameProvider(a:ProviderConfigSecret,b:ProviderConfigSecret):boolean {
  return a.id===b.id&&a.baseUrl===b.baseUrl&&a.requestPath===b.requestPath&&a.version===b.version&&
    a.apiCompat===b.apiCompat&&a.authMethod===b.authMethod&&a.credentialPoolId===b.credentialPoolId&&
    a.upstreamProxyUrl===b.upstreamProxyUrl&&a.apiKey===b.apiKey;
}
function sameCandidate(a:CandidateModelRequestRoute,b:CandidateModelRequestRoute):boolean {
  return projectSubagentEndpointFingerprint(a.candidate)===projectSubagentEndpointFingerprint(b.candidate)&&
    sameProvider(a.provider,b.provider);
}
function sameSelection(a:Selected,b:Selected):boolean{
  return a.modelId===b.modelId&&a.apiCompat===b.apiCompat&&sameProvider(a.provider,b.provider)&&
    (a.candidate&&b.candidate?sameCandidate(a.candidate,b.candidate):!a.candidate&&!b.candidate);
}

/** Only the host receives provider secrets. Each actual SDK session owns one
 * registered Bridge credential and exact current endpoint; the session may
 * reuse it across its turns, never across another assistant/worker. */
export function createAssistantSdkBindingFactory(
  store:ProviderReader,providerId:string,baseUrl:string,
):AssistantSdkBindingFactory{
  return async request=>{
    request.verify();
    const selected=selectRoute(store,providerId,request.model);
    const candidate=selected.candidate?.candidate;
    let alias="";
    const binding=registerAnthropicModelBinding(baseUrl.replace(/\/v1\/?$/,""),[
      runtimeRouteToProxyRoute({role:"main",provider:selected.provider,modelId:selected.modelId,
        apiCompat:selected.apiCompat,...(candidate?{candidateModelId:candidate.id}:{}),
        ...(candidate?.manualSpec?{manualSpec:candidate.manualSpec}:{}),
        ...(candidate?.modelsDevMapping?{modelsDevMapping:candidate.modelsDevMapping}:{}),
        ...(request.thinkingEffort?{thinkingEffort:request.thinkingEffort}:{})},
        {...(candidate?.manualSpec?.contextTokens?{contextTokens:candidate.manualSpec.contextTokens}:{})}),
    ],{
      ...(request.threadId?{threadId:request.threadId}:{}),
      authorizeRequest:input=>{
        request.verify();
        if(!request.active())return false;
        if(!sameSelection(selected,selectRoute(store,providerId,request.model)))return false;
        if(input.face==="models")return true;
        if(input.requestedModel!==alias&&input.requestedModel!==alias.replace(/\[1m\]$/i,""))return false;
        // A model id alone or caller-supplied provider header may not substitute
        // another candidate route or endpoint, even if the upstream name matches.
        if(selected.candidate&&(!input.candidateRoute||!sameCandidate(selected.candidate,input.candidateRoute)))return false;
        if(!selected.candidate&&input.candidateRoute)return false;
        return request.agent==="claude"? input.face==="messages":
          input.face===(selected.apiCompat==="anthropic"?"messages":
            selected.apiCompat==="openai_responses"?"responses":"chat_completions");
      },
    });
    alias=binding.routes[0]!.aliasModelId;
    return {apiKey:binding.apiKey,bindingId:binding.bindingId,baseUrl:binding.baseUrl,aliasModelId:alias,
      apiCompat:selected.apiCompat,close:binding.close};
  };
}
