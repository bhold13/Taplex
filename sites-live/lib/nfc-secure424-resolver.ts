import {requireDatabase} from "@/lib/runtime";
import {ensureDatabaseSchema} from "@/lib/database";
import {developmentUid,developmentKeyProvider} from "@/server/secure/development";
import {authenticateSecureTag,parseSdm} from "@/lib/nfc-secure";
import {resolveNfcTag} from "@/lib/nfc-experiences";
import {recordNfcTap} from "@/lib/nfc-analytics";
import {enforceRateLimit,requestFingerprint} from "@/lib/taplex-auth";

export async function resolveSecure424(request:Request,publicId?:string):Promise<Response>{
 try{
  await ensureDatabaseSchema();const db=requireDatabase(),url=new URL(request.url),input=parseSdm(url.searchParams);
  await enforceRateLimit(`secure424:${await requestFingerprint(request)}`,60);
  if(!input&&!publicId)return unavailable("Authentication Failed",400);
  if(!publicId){
   if(!input)return unavailable("Authentication Failed",400);
   const provider=developmentKeyProvider();if(!provider)return unavailable("Security Check Unavailable",503);
   const uid=developmentUid(input.piccData);if(!uid)return unavailable("Authentication Failed",403);
   const unit=await db.prepare("SELECT secure_public_id,resolver_token FROM nfc_units WHERE secure_uid_hex=? AND secure_key_state='development' AND secure_public_id IS NOT NULL").bind(uid).first<{secure_public_id:string;resolver_token:string|null}>();
   if(!unit?.resolver_token)return unavailable("Secure tag not registered",404);
   const verification=await provider.verifySdm("development:runtime",1,input);
   if(verification.authResult!=="VERIFIED"){
    await authenticateSecureTag(unit.resolver_token,url.searchParams,request);
    return unavailable("Authentication Failed",403);
   }
   // Do not consume the counter before canonical handling or double-count it.
   const canonical=new URL(`/s/${unit.secure_public_id}`,url.origin);canonical.search=new URLSearchParams({e:input.piccData,c:input.cmac}).toString();
   return new Response(null,{status:303,headers:{Location:canonical.href,"Cache-Control":"private, no-store"}});
  }
  if(!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(publicId))return unavailable("Secure tag not registered",404);
  const unit=await db.prepare("SELECT id,resolver_token,status,secure_key_state FROM nfc_units WHERE secure_public_id=? AND security_mode='NTAG424DNA'").bind(publicId).first<{id:string;resolver_token:string|null;status:string;secure_key_state:string|null}>();
  if(!unit?.resolver_token)return unavailable("Secure tag not registered",404);
  const secure=await authenticateSecureTag(unit.resolver_token,url.searchParams,request);
  if(!secure.allowed||secure.authResult!=="VERIFIED")return unavailable(secure.authResult==="SECURITY_NOT_CONFIGURED"?"Security Check Unavailable":secure.freshnessResult==="REPLAY"?"This secure tap is stale. Tap the physical tag again.":"Authentication Failed",input?403:400);
  const resolution=await resolveNfcTag(unit.resolver_token);
  if(!resolution.ok)return unavailable("This TapLex unit is unavailable in its current state.",403);
  await recordNfcTap({id:unit.id,status:unit.status,destinationId:resolution.destinationId},request,resolution.destination,secure);
  const destination=new URL(resolution.destination,url.origin);
  if(destination.pathname.startsWith("/p/"))destination.searchParams.set("source","nfc");
  return new Response(null,{status:303,headers:{Location:destination.href,"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-TapLex-Key-State":unit.secure_key_state||"production"}});
 }catch{return unavailable("Security Check Unavailable",503);}
}
function unavailable(message:string,status:number){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TapLex Secure</title><body style="background:#090909;color:#e3c37b;font-family:system-ui;padding:2rem"><main style="max-width:600px;margin:auto;border:1px solid #aa8a45;padding:2rem;border-radius:16px"><h1>TAPLEX SECURE</h1><p>${message}</p><p>Please tap your physical tag again or contact its owner.</p></main></body></html>`,{status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});}
