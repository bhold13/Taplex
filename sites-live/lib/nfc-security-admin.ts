import {saveAdminTagDestination} from "@/lib/nfc-admin-destination";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { sha256Base64Url, secureRandomToken } from "@/lib/security";
import { secureKeyProvider } from "@/lib/nfc-key-provider";
import { authenticateSecureTag } from "@/lib/nfc-secure";
import { secureNdef } from "@/server/secure/ndef.mjs";

export async function securityDetails(unitId:string) {
 await ensureDatabaseSchema();const db=requireDatabase();
 const unit=await db.prepare(`SELECT u.id,u.owner_user_id,u.serial_number,u.secure_key_state,u.chip_type,(SELECT COUNT(*) FROM nfc_schedule_rules s WHERE s.unit_id=u.id AND s.enabled=1) schedule_count,u.status,u.security_mode,u.security_status,u.secure_key_state,u.secure_public_id,u.secure_uid_hex,u.security_key_version,u.last_verified_counter,u.last_verified_at,u.provisioned_at,u.revoked_at,u.resolver_token,u.destination_id,b.batch_number,d.name destination_name,d.internal_path,d.external_url FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id LEFT JOIN nfc_destinations d ON d.id=u.destination_id WHERE u.id=?`).bind(unitId).first<Record<string,unknown>>();
 if(!unit)throw new Error("Tag not found.");
 const [events,stats,jobs,alerts]=await Promise.all([
 db.prepare("SELECT id,auth_result,freshness_result,counter,key_version,purpose,created_at FROM nfc_auth_events WHERE unit_id=? ORDER BY created_at DESC,rowid DESC LIMIT 50").bind(unitId).all(),
 db.prepare("SELECT auth_result,freshness_result,COUNT(*) count FROM nfc_auth_events WHERE unit_id=? AND purpose='tap' GROUP BY auth_result,freshness_result").bind(unitId).all(),
 db.prepare("SELECT id,status,key_version,failure_code,created_at,completed_at FROM nfc_provisioning_jobs WHERE unit_id=? ORDER BY created_at DESC LIMIT 20").bind(unitId).all(),
 db.prepare("SELECT id,kind,created_at,resolved_at FROM nfc_security_alerts WHERE unit_id=? ORDER BY created_at DESC LIMIT 20").bind(unitId).all()
 ]);
 const activity=await db.prepare("SELECT SUM(CASE WHEN primary_dedupe_key LIKE 'secure:%' THEN 1 ELSE 0 END) secure_taps,SUM(CASE WHEN primary_dedupe_key NOT LIKE 'secure:%' THEN 1 ELSE 0 END) standard_taps FROM nfc_tap_events WHERE unit_id=? AND deduplicated=0").bind(unitId).first();
 return {activity,unit,events:events.results||[],stats:stats.results||[],jobs:jobs.results||[],alerts:alerts.results||[],providerConfigured:Boolean(secureKeyProvider())};
}
export async function securityAction(raw:Record<string,unknown>,email:string,request:Request) {
 const id=String(raw.unitId||""),action=String(raw.action||"");
 if(action==="set_destination")return saveAdminTagDestination(raw,email,request);
 const details=await securityDetails(id),unit=details.unit,db=requireDatabase(),now=new Date().toISOString();
 if(action==="test") {
  const url=new URL(String(raw.tapUrl||""));if(url.origin!=="https://taplex.co"||url.pathname!==`/t/${unit.resolver_token}`)throw new Error("Use this tag's permanent TapLex URL.");
  const result=await authenticateSecureTag(String(unit.resolver_token),url.searchParams,request,{purpose:"test"});
  return {authResult:result.authResult,freshnessResult:result.freshnessResult,counter:result.counter,message:"Diagnostic only. No tap, check-in or benefit was recorded."};
 }
 if(action==="provision") {
  if(!details.providerConfigured)throw new Error("Connect the protected key-provider service before provisioning.");
  if(unit.security_mode!=="NTAG424DNA"||unit.chip_type!=="NTAG 424 DNA")throw new Error("Choose a TapLex Secure tag batch.");
  if(!unit.resolver_token)throw new Error("This legacy resolver cannot be recovered. Do not rewrite the physical tag.");
  if(unit.security_status==="REVOKED")throw new Error("Restore the tag before re-provisioning.");
  const reference=String(raw.keyReference||""),version=Number(raw.keyVersion),uidHash=String(raw.uidHash||"").toLowerCase();
  if(!/^(kms|hsm|sam):[A-Za-z0-9_:/.-]{1,150}$/.test(reference)||/^[a-f0-9]{32}$/i.test(reference)||!Number.isInteger(version)||version<1||version>255||!/^[a-f0-9]{64}$/.test(uidHash))throw new Error("Enter an opaque key reference, version 1–255, and the physical UID hash from the reader.");
  const existingChip=await db.prepare("SELECT chip_uid_hash,security_key_version FROM nfc_units WHERE id=?").bind(id).first<{chip_uid_hash:string|null;security_key_version:number|null}>();
  if(existingChip?.chip_uid_hash&&existingChip.chip_uid_hash!==uidHash)throw new Error("Re-provisioning must use the same physical tag. Use existing replacement controls for a different tag.");
  if(existingChip?.security_key_version!==null&&existingChip?.security_key_version!==undefined&&version<existingChip.security_key_version)throw new Error("Key version rollback is not allowed.");
  if(unit.provisioned_at&&raw.confirm!==unit.serial_number)throw new Error("Type the exact serial number to re-provision. Existing identity and counter history stay intact.");
  const active=await db.prepare("SELECT id FROM nfc_provisioning_jobs WHERE unit_id=? AND status='QUEUED' AND expires_at>?").bind(id,now).first();if(active)throw new Error("A provisioning job is already queued. Complete or wait for it to expire.");
  const token=secureRandomToken(32),jobId=crypto.randomUUID(),expires=new Date(Date.now()+15*60000).toISOString();
  await db.batch([
   db.prepare("INSERT INTO nfc_provisioning_jobs(id,unit_id,actor_email,key_reference,key_version,token_hash,expires_at,expected_uid_hash) VALUES(?,?,?,?,?,?,?,?)").bind(jobId,id,email,reference,version,await sha256Base64Url(token),expires,uidHash),
   db.prepare("UPDATE nfc_units SET security_status='PROVISIONING' WHERE id=? AND revoked_at IS NULL").bind(id)
  ]);
  return {jobId,jobToken:token,expiresAt:expires,message:"Job queued for 15 minutes. Run the desktop utility with this one-time job token. No AES key is included."};
 }
 if(action==="revoke")await db.prepare("UPDATE nfc_units SET security_status='REVOKED',revoked_at=? WHERE id=? AND security_mode!='STANDARD'").bind(now,id).run();
 else if(action==="restore")await db.prepare("UPDATE nfc_units SET security_status=CASE WHEN secure_key_state='development' THEN 'DEV_REGISTERED' WHEN provisioned_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM nfc_provisioning_jobs j WHERE j.unit_id=nfc_units.id AND j.status!='PROVISIONED' AND j.created_at>=nfc_units.provisioned_at) THEN 'PROVISIONED' ELSE 'NOT_CONFIGURED' END,revoked_at=NULL WHERE id=? AND security_mode!='STANDARD' AND revoked_at IS NOT NULL").bind(id).run();
 else throw new Error("Choose a supported security action.");
 await db.prepare("INSERT INTO nfc_audit_logs(id,unit_id,actor_email,actor_role,action,metadata_json,created_at) VALUES(?,?,?,'admin',?,'{}',?)").bind(crypto.randomUUID(),id,email,`security.${action}`,now).run();
 return {message:action==="revoke"?"Secure authentication revoked.":"Security state restored. Ownership and counter history preserved."};
}
export async function provisioningJob(request:Request) {
 await ensureDatabaseSchema();const url=new URL(request.url),id=url.searchParams.get("jobId")||"",token=request.headers.get("authorization")?.replace(/^Bearer /,"")||"";
 if(!token)throw new Error("Job authorization required.");
 const job=await requireDatabase().prepare(`SELECT j.*,u.resolver_token,u.serial_number,u.revoked_at FROM nfc_provisioning_jobs j JOIN nfc_units u ON u.id=j.unit_id WHERE j.id=? AND j.token_hash=? AND j.status='QUEUED' AND j.expires_at>?`).bind(id,await sha256Base64Url(token),new Date().toISOString()).first<Record<string,unknown>>();
 if(!job||job.revoked_at)throw new Error("Job unavailable or expired.");return job;
}
export function provisioningPlan(job:Record<string,unknown>){return {jobId:job.id,unitId:job.unit_id,keyReference:job.key_reference,keyVersion:job.key_version,uidHash:job.expected_uid_hash,...secureNdef(`https://taplex.co/t/${job.resolver_token}`)};}
export async function completeProvisioning(job:Record<string,unknown>,raw:Record<string,unknown>) {
 const db=requireDatabase(),now=new Date().toISOString();
 if(raw.failed===true){await db.batch([db.prepare("UPDATE nfc_provisioning_jobs SET status='FAILED',failure_code='READER_OR_PROVIDER_FAILED',completed_at=? WHERE id=?").bind(now,job.id),db.prepare("UPDATE nfc_units SET security_status='FAILED' WHERE id=? AND revoked_at IS NULL").bind(job.unit_id)]);return {message:"Provisioning failed. Inspect the physical configuration before re-provisioning."};}
 const provider=secureKeyProvider();if(!provider)throw new Error("Security provider unavailable.");
 // The protected service must attest read-back of chip identity, key versions,
 // NDEF bytes and file settings. Browser-supplied success flags are insufficient.
 const endpoint=runtimeEnv.TAPLEX_SECURE_PROVIDER_URL!;
 const response=await fetch(new URL("provision/attest",endpoint.endsWith("/")?endpoint:`${endpoint}/`),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${runtimeEnv.TAPLEX_SECURE_PROVIDER_TOKEN}`},body:JSON.stringify({receipt:String(raw.receipt||""),plan:provisioningPlan(job)}),redirect:"error",signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw new Error("Provider could not attest the written configuration.");
 const attested=await response.json() as {verified?:boolean};if(attested.verified!==true)throw new Error("Written configuration was not verified.");
 const tapUrl=new URL(String(raw.tapUrl||""));if(tapUrl.origin!=="https://taplex.co"||tapUrl.pathname!==`/t/${job.resolver_token}`)throw new Error("The test read did not match this permanent resolver.");
 const e=tapUrl.searchParams.get("e")||"",c=tapUrl.searchParams.get("c")||"";
 if(!/^[a-f0-9]{32}$/i.test(e)||!/^[a-f0-9]{16}$/i.test(c)||tapUrl.searchParams.getAll("e").length!==1||tapUrl.searchParams.getAll("c").length!==1)throw new Error("The test read contained invalid SDM data.");
 const verified=await provider.verifySdm(String(job.key_reference),Number(job.key_version),{piccData:e,cmac:c});
 if(verified.authResult!=="VERIFIED"||verified.uidHash!==job.expected_uid_hash)throw new Error("End-to-end tag authentication failed.");
 await db.batch([
 db.prepare("UPDATE nfc_units SET security_status='PROVISIONED',security_key_reference=?,security_key_version=?,chip_uid_hash=?,provisioned_at=?,chip_uid_encrypted=NULL WHERE id=? AND revoked_at IS NULL AND security_status='PROVISIONING' AND EXISTS(SELECT 1 FROM nfc_provisioning_jobs j WHERE j.id=? AND j.status='QUEUED' AND j.expires_at>? AND j.rowid=(SELECT MAX(j2.rowid) FROM nfc_provisioning_jobs j2 WHERE j2.unit_id=nfc_units.id))").bind(job.key_reference,job.key_version,job.expected_uid_hash,now,job.unit_id,job.id,now),
 db.prepare("UPDATE nfc_provisioning_jobs SET status=CASE WHEN EXISTS(SELECT 1 FROM nfc_units WHERE id=? AND security_status='PROVISIONED' AND security_key_reference=? AND security_key_version=?) THEN 'PROVISIONED' ELSE 'FAILED' END,completed_at=? WHERE id=? AND status='QUEUED' AND expires_at>? AND rowid=(SELECT MAX(j2.rowid) FROM nfc_provisioning_jobs j2 WHERE j2.unit_id=nfc_provisioning_jobs.unit_id)").bind(job.unit_id,job.key_reference,job.key_version,now,job.id,now)
 ]);
 const done=await db.prepare("SELECT status FROM nfc_provisioning_jobs WHERE id=?").bind(job.id).first<{status:string}>();if(done?.status!=="PROVISIONED")throw new Error("Tag state changed during provisioning.");
 return {message:"Provisioned after configuration attestation and backend SDM verification. Test a physical phone tap next."};
}
