// Server-only development adapter. Never import from a client component.
import { createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { runtimeEnv } from "@/lib/runtime";
import { cmac, sessionVector, truncateMac, equal, verifySdm } from "./sdm.mjs";
import type { SecureKeyProvider } from "@/lib/nfc-key-provider";

function keys() {
  const meta=runtimeEnv.NTAG424_DEV_META_KEY, file=runtimeEnv.NTAG424_DEV_FILE_KEY;
  if (!meta || !file || !/^[a-fA-F0-9]{32}$/.test(meta) || !/^[a-fA-F0-9]{32}$/.test(file)) return null;
  return {meta:Buffer.from(meta,"hex"),file:Buffer.from(file,"hex")};
}
function decrypt(key:Buffer,encrypted:Buffer) {
 const cipher=createDecipheriv("aes-128-cbc",key,Buffer.alloc(16));cipher.setAutoPadding(false);
 return Buffer.concat([cipher.update(encrypted),cipher.final()]);
}
function encrypt(key:Buffer,block:Uint8Array) {
 const cipher=createCipheriv("aes-128-ecb",key,Buffer.alloc(0));cipher.setAutoPadding(false);
 return Buffer.concat([cipher.update(block),cipher.final()]);
}
export function developmentUid(piccData:string):string|null {
 const configured=keys();if(!configured||!/^[a-fA-F0-9]{32}$/.test(piccData))return null;
 try{const clear=decrypt(configured.meta,Buffer.from(piccData,"hex"));return clear.length===16&&clear[0]===0xC7?clear.subarray(1,8).toString("hex").toUpperCase():null;}catch{return null;}
}
export function developmentKeyProvider():SecureKeyProvider|null {
 const configured=keys();if(!configured)return null;
 return {async verifySdm(_reference,_version,input){
  try {
   const result=await verifySdm(input,{
    decryptMeta:(encrypted:Buffer)=>decrypt(configured.meta,encrypted),
    encryptRead:(block:Uint8Array)=>encrypt(configured.file,block),
    encryptSession:(session:Buffer,block:Uint8Array)=>encrypt(session,block)
   });
   if(result.authResult!=="VERIFIED")return {authResult:result.authResult as "INVALID_CMAC"|"INVALID_PICC_DATA"};
   return {authResult:"VERIFIED",counter:result.counter,uidHash:createHash("sha256").update(result.uid!).digest("hex")};
  }catch{return {authResult:"SECURITY_NOT_CONFIGURED"};}
 }};
}

// Admin diagnostics return public evidence only, never keys or session material.
export async function diagnoseDevelopmentSdm(piccData:string, supplied:string, expectedUid:string) {
 const configured=keys();if(!configured)return {authResult:"KEYS_NOT_CONFIGURED"};
 let clear:Buffer;
 try{clear=decrypt(configured.meta,Buffer.from(piccData,"hex"));}catch{return {authResult:"INVALID_PICC_DATA"};}
 if(clear.length!==16||clear[0]!==0xC7)return {authResult:"INVALID_PICC_DATA"};
 const uid=clear.subarray(1,8),ctr=clear.subarray(8,11),uidHex=uid.toString("hex").toUpperCase();
 if(uidHex!==expectedUid.toUpperCase())return {authResult:"UID_MISMATCH"};
 const session=await cmac((block:Uint8Array)=>encrypt(configured.file,block),sessionVector(uid,ctr));
 const expected=Buffer.from(truncateMac(await cmac((block:Uint8Array)=>encrypt(Buffer.from(session),block),new Uint8Array())));
 const valid=equal(expected,Buffer.from(supplied,"hex"));
 return {authResult:valid?"VERIFIED":"MAC_INVALID",...(valid?{uidHex,counter:ctr[0]|ctr[1]<<8|ctr[2]<<16}:{}),receivedMac:supplied.toUpperCase(),expectedMac:expected.toString("hex").toUpperCase(),macValid:valid};
}
