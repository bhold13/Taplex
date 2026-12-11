import {parseSdm} from "@/lib/nfc-secure";
import {diagnoseDevelopmentSdm} from "@/server/secure/development";

// The authorized caller loads this exact unit by id. Never discover another unit from a URL.
export async function diagnoseSecure424(unit:Record<string,unknown>,value:string){
 const message="Diagnostic verification only. No physical tap or benefit counted.";
 const base={unitId:unit.id,publicId:unit.secure_public_id,keyState:unit.secure_key_state,message,allowed:false};
 const failure=(authResult:string)=>({...base,authResult});
 let url:URL;
 try{url=new URL(value,"https://taplex.co");}catch{return failure("INVALID_URL");}
 const input=parseSdm(url.searchParams);
 if(url.origin!=="https://taplex.co"||url.username||url.password||url.hash||!input)return failure("INVALID_URL");
 if(!unit.secure_public_id||!unit.secure_uid_hex)return failure("SECURITY_NOT_CONFIGURED");
 if(!["/s",`/s/${unit.secure_public_id}`,`/t/${unit.resolver_token}`].includes(url.pathname))return failure("INVALID_URL");
 if(unit.security_mode!=="NTAG424DNA"||unit.secure_sdm_mode!=="SDM"||unit.secure_key_state!=="development")return failure("UNSUPPORTED_SECURITY_MODE");
 try{
  const result=await diagnoseDevelopmentSdm(input.piccData,input.cmac,String(unit.secure_uid_hex));
  return {...base,...result,inventoryMatch:result.authResult==="VERIFIED",chipType:"NTAG424DNA"};
 }catch{return failure("CRYPTO_UNAVAILABLE");}
}
