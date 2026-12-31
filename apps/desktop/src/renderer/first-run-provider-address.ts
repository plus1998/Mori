import {safeOrigin} from "./candidate-model-controls";

/** The quick guide accepts the API root users actually paste, e.g. /v1.
 * Stored providers separate the origin, route prefix and version; the native
 * protocol clients append /version/operation. Never append the same version
 * twice and never infer a different credential origin. */
export function splitFirstRunProviderAddress(input:string):{baseUrl:string;requestPath:string;version:string}|undefined {
  if(!safeOrigin(input.trim()))return undefined;
  const url=new URL(input.trim());
  const path=url.pathname.replace(/\/+$/,"");
  // Individual operations are not API roots. Refuse them rather than quietly
  // changing the address in a way the owner did not choose.
  if(/\/(?:models|messages|responses|chat\/completions)$/i.test(path))return undefined;
  const parts=path.split("/").filter(Boolean);
  let version="v1";
  const last=parts.at(-1);
  if(last&&/^v\d[\w.-]*$/i.test(last)){version=last;parts.pop();}
  // Official Gemini OpenAI compatibility uses /v1beta/openai as its API root.
  else if(last==="openai"&&/^v\d[\w.-]*$/i.test(parts.at(-2)??"")){version=last;parts.pop();}
  return {baseUrl:url.origin,requestPath:parts.length?"/"+parts.join("/"):"",version};
}
