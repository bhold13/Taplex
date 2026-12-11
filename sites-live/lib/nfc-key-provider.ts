import { runtimeEnv } from "@/lib/runtime";

export type SdmInput = { piccData: string; cmac: string };
export type KeyVerification = {authResult:"VERIFIED"|"INVALID_CMAC"|"INVALID_PICC_DATA"|"SECURITY_NOT_CONFIGURED";counter?:number;uidHash?:string};
export interface SecureKeyProvider {
  verifySdm(reference:string,version:number,input:SdmInput):Promise<KeyVerification>;
}
/** Reference-only interface. The protected provider owns AES/KMS/HSM operations. */
export function secureKeyProvider(): SecureKeyProvider | null {
  const endpoint=runtimeEnv.TAPLEX_SECURE_PROVIDER_URL, token=runtimeEnv.TAPLEX_SECURE_PROVIDER_TOKEN;
  if(!endpoint||!token) return null;
  let url:URL;try{url=new URL(endpoint);}catch{return null;}
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)return null;
  return {async verifySdm(reference,version,input) {
    try {
      const response=await fetch(new URL("verify",url.href.endsWith("/")?url.href:`${url.href}/`),{
        method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},
        body:JSON.stringify({keyReference:reference,keyVersion:version,profile:"ENCRYPTED_PICC_EMPTY_MAC",...input}),
        redirect:"error",signal:AbortSignal.timeout(5000)
      });
      if(!response.ok)return {authResult:"SECURITY_NOT_CONFIGURED"};
      const data=await response.json() as KeyVerification;
      if(data.authResult==="VERIFIED" && Number.isInteger(data.counter)&&data.counter!>=0&&data.counter!<=0xffffff&&/^[a-f0-9]{64}$/i.test(data.uidHash||""))return {authResult:"VERIFIED",counter:data.counter,uidHash:data.uidHash!.toLowerCase()};
      if(data.authResult==="INVALID_CMAC"||data.authResult==="INVALID_PICC_DATA")return {authResult:data.authResult};
    }catch{/* No provider response, exception or cryptographic material is logged. */}
    return {authResult:"SECURITY_NOT_CONFIGURED"};
  }};
}
