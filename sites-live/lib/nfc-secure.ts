import { developmentKeyProvider } from "@/server/secure/development";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { NFC_TOKEN_PATTERN, resolverHash, requestIdentifier } from "@/lib/nfc-core";
import { secureKeyProvider, type SdmInput, type SecureKeyProvider } from "@/lib/nfc-key-provider";
import { enforceRateLimit, requestFingerprint } from "@/lib/taplex-auth";

export type AuthResult="VERIFIED"|"INVALID_CMAC"|"INVALID_PICC_DATA"|"UNKNOWN_TAG"|"SECURITY_NOT_CONFIGURED"|"REVOKED";
export type Freshness="FRESH"|"DUPLICATE"|"REPLAY"|"UNKNOWN";
export type SecureResult={mode:"STANDARD"|"NTAG424DNA";authResult:AuthResult;freshnessResult:Freshness;eventId?:string;counter?:number;allowed:boolean};
export type SecurityUnit={secure_key_state:string|null;id:string;security_mode:string;security_status:string;security_key_reference:string|null;security_key_version:number|null;chip_uid_hash:string|null;last_verified_counter:number|null;revoked_at:string|null;destination_id:string|null;status:string};

export function parseSdm(params:URLSearchParams): SdmInput|null {
  // Exactly two canonical mirror values. No ambiguous duplicate or encoded aliases.
  if(params.getAll("e").length!==1||params.getAll("c").length!==1||!/^[A-Fa-f0-9]{32}$/.test(params.get("e")||"")||!/^[A-Fa-f0-9]{16}$/.test(params.get("c")||""))return null;
  return {piccData:params.get("e")!.toUpperCase(),cmac:params.get("c")!.toUpperCase()};
}
export async function authenticateSecureTag(slug:string,params:URLSearchParams,request:Request,options:{purpose?:"tap"|"test";provider?:SecureKeyProvider|null}={}):Promise<SecureResult> {
  await ensureDatabaseSchema();
  const db=requireDatabase();
  const unit=NFC_TOKEN_PATTERN.test(slug)?await db.prepare("SELECT id,secure_key_state,security_mode,security_status,security_key_reference,security_key_version,chip_uid_hash,last_verified_counter,revoked_at,destination_id,status FROM nfc_units WHERE slug_hash=?").bind(await resolverHash(slug)).first<SecurityUnit>():null;
  const mode=unit?.security_mode==="STANDARD"?"STANDARD":"NTAG424DNA";
  if(unit&&mode==="STANDARD")return {mode,authResult:"SECURITY_NOT_CONFIGURED",freshnessResult:"UNKNOWN",allowed:true};
  await enforceRateLimit(`secure:${unit?.id||"unknown"}:${await requestFingerprint(request)}`,60);
  let authResult:AuthResult="UNKNOWN_TAG",counter:number|undefined;
  const input=parseSdm(params), provider=options.provider===undefined?(unit?.secure_key_state==="development" ? developmentKeyProvider() : secureKeyProvider()):options.provider;
  if(unit) {
    if(unit.revoked_at||unit.security_status==="REVOKED")authResult="REVOKED";
    else if(unit.security_mode!=="NTAG424DNA"||!(unit.security_status==="PROVISIONED" || (unit.secure_key_state==="development" && ["DEV_REGISTERED","DEV_VERIFIED"].includes(unit.security_status)))||!unit.chip_uid_hash||!unit.security_key_reference||unit.security_key_version===null||!provider)authResult="SECURITY_NOT_CONFIGURED";
    else if(!input)authResult="INVALID_PICC_DATA";
    else {
      const verified=await provider.verifySdm(unit.security_key_reference,unit.security_key_version,input);
      authResult=verified.authResult;
      if(authResult==="VERIFIED") {
        if(verified.uidHash!==unit.chip_uid_hash)authResult="INVALID_PICC_DATA";
        else counter=verified.counter;
      }
    }
  }
  const id=crypto.randomUUID(),now=new Date().toISOString(),purpose=options.purpose||"tap";
  let freshnessResult:Freshness="UNKNOWN";
  if(authResult==="VERIFIED"&&counter!==undefined&&unit) {
    if(purpose==="test") {
      // Diagnostics authenticate but never consume a counter or grant a benefit.
      freshnessResult=unit.last_verified_counter===null||counter>unit.last_verified_counter?"FRESH":counter===unit.last_verified_counter?"DUPLICATE":"REPLAY";
      await insertEvent(id,unit,authResult,freshnessResult,counter,request,purpose);
    }else {
      // D1 batch is transactional. The compare-and-swap owns this counter exactly once.
      await db.batch([
        db.prepare("UPDATE nfc_units SET last_verified_counter=?,last_verified_at=?,last_auth_event_id=?,secure_verified_tap_count=secure_verified_tap_count+1,security_status=CASE WHEN secure_key_state='development' THEN 'DEV_VERIFIED' ELSE security_status END WHERE id=? AND security_status IN ('PROVISIONED','DEV_REGISTERED','DEV_VERIFIED') AND revoked_at IS NULL AND security_key_version=? AND status IN ('active','unclaimed') AND (last_verified_counter IS NULL OR last_verified_counter<?)").bind(counter,now,id,unit.id,unit.security_key_version,counter),
        db.prepare(`INSERT INTO nfc_auth_events(id,unit_id,auth_result,freshness_result,counter,key_version,destination_id,request_id,purpose,created_at)
        SELECT ?,id,CASE WHEN revoked_at IS NOT NULL OR security_status='REVOKED' THEN 'REVOKED' WHEN security_key_version!=? OR security_status NOT IN ('PROVISIONED','DEV_REGISTERED','DEV_VERIFIED') THEN 'SECURITY_NOT_CONFIGURED' ELSE 'VERIFIED' END,
        CASE WHEN last_auth_event_id=? THEN 'FRESH' WHEN last_verified_counter=? THEN 'DUPLICATE' WHEN last_verified_counter>? THEN 'REPLAY' ELSE 'UNKNOWN' END,?,security_key_version,destination_id,?,'tap',? FROM nfc_units WHERE id=?`)
        .bind(id,unit.security_key_version,id,counter,counter,counter,requestIdentifier(request),now,unit.id)
      ]);
      const stored=await db.prepare("SELECT auth_result,freshness_result FROM nfc_auth_events WHERE id=?").bind(id).first<{auth_result:AuthResult;freshness_result:Freshness}>();
      authResult=stored?.auth_result||"SECURITY_NOT_CONFIGURED";freshnessResult=stored?.freshness_result||"UNKNOWN";
    }
  }else await insertEvent(id,unit,authResult,freshnessResult,null,request,purpose);
  if (purpose==="tap" && unit && (freshnessResult==="DUPLICATE" || freshnessResult==="REPLAY")) await db.prepare("UPDATE nfc_units SET secure_replay_count=secure_replay_count+1 WHERE id=?").bind(unit.id).run();
  if (purpose==="tap" && unit && authResult!=="VERIFIED") await db.prepare("UPDATE nfc_units SET secure_invalid_count=secure_invalid_count+1 WHERE id=?").bind(unit.id).run();
  if(authResult!=="VERIFIED"||freshnessResult==="REPLAY")await db.prepare("INSERT INTO nfc_security_alerts(id,unit_id,event_id,kind,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),unit?.id||null,id,freshnessResult==="REPLAY"?"REPLAY":authResult,now).run();
  return {mode,authResult,freshnessResult,eventId:id,counter,allowed:authResult==="VERIFIED"&&(freshnessResult==="FRESH"||freshnessResult==="DUPLICATE")};
}
async function insertEvent(id:string,unit:SecurityUnit|null,auth:AuthResult,fresh:Freshness,counter:number|null,request:Request,purpose:string){
  await requireDatabase().prepare("INSERT INTO nfc_auth_events(id,unit_id,auth_result,freshness_result,counter,key_version,destination_id,request_id,purpose) VALUES(?,?,?,?,?,?,?,?,?)").bind(id,unit?.id||null,auth,fresh,counter,unit?.security_key_version??null,unit?.destination_id||null,requestIdentifier(request),purpose).run();
}
