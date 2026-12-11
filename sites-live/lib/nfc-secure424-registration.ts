import {createHash} from "node:crypto";
import {ensureDatabaseSchema} from "@/lib/database";
import {requireDatabase} from "@/lib/runtime";
import {getOrCreateTaplexAccount} from "@/lib/nfc";
import {createDestinationToken,validatedNfcDestination,requestIdentifier} from "@/lib/nfc-core";
import {normalizeEmail} from "@/lib/security";
import type {TapLexUser} from "@/lib/taplex-auth";
import {diagnoseSecure424} from "@/lib/nfc-secure424-diagnostic";

export async function secure424Choices(){
 await ensureDatabaseSchema();const db=requireDatabase();
 const [profiles,experiences,events,programs,products]=await Promise.all([
  db.prepare("SELECT id,handle,display_name FROM profiles WHERE published=1 ORDER BY display_name").all<{id:string;handle:string;display_name:string}>(),
  db.prepare("SELECT id,slug,title,experience_type FROM experiences WHERE status='published' ORDER BY title").all<{id:string;slug:string;title:string;experience_type:string}>(),
  db.prepare("SELECT event_code,event_name FROM event_nfc_events WHERE status='active' ORDER BY event_name").all<{event_code:string;event_name:string}>(),
  db.prepare("SELECT slug,name FROM membership_programs WHERE status='active' AND visibility='public' ORDER BY name").all<{slug:string;name:string}>(),
  db.prepare("SELECT p.slug,p.name,s.handle store_handle FROM products p LEFT JOIN profiles s ON s.id=p.profile_id AND s.published=1 WHERE p.active=1 AND p.archived=0 ORDER BY p.name").all<{slug:string;name:string;store_handle:string|null}>()
 ]);
 return {destinations:[
  ...(profiles.results||[]).map(p=>({kind:"profile",label:p.display_name,url:`/p/${p.handle}`})),
  ...(experiences.results||[]).map(e=>({kind:["music","event","membership","product"].includes(e.experience_type)?e.experience_type:"experience",label:e.title,url:`/x/${e.slug}`})),
  ...(events.results||[]).map(e=>({kind:"event",label:e.event_name,url:`/events/${e.event_code}`})),
  ...(programs.results||[]).map(p=>({kind:"membership",label:p.name,url:`/m/${p.slug}`})),
  ...(products.results||[]).map(p=>({kind:"product",label:p.name,url:p.store_handle?`/p/${p.store_handle}`:`/order#${p.slug}`}))
 ]};
}
export async function manageSecure424(raw:Record<string,unknown>,user:TapLexUser,request:Request){
 await ensureDatabaseSchema();const db=requireDatabase(),unitId=String(raw.unitId||"");
 const unit=await db.prepare("SELECT * FROM nfc_units WHERE id=?").bind(unitId).first<Record<string,unknown>>();if(!unit)throw new Error("Choose an existing NFC inventory unit.");
 const action=String(raw.action||"");
 if(action==="remove"){
  if(raw.confirm!==unit.serial_number)throw new Error("Type the exact serial number to remove Secure 424 metadata.");
  if(!unit.secure_public_id)throw new Error("This unit has no Secure 424 metadata to remove.");
  const previous=unit.secure_previous_config?JSON.parse(String(unit.secure_previous_config)) as Record<string,unknown>:{mode:"STANDARD",status:"NOT_CONFIGURED",reference:null,version:null,uidHash:null};
  await db.batch([
   db.prepare("UPDATE nfc_units SET secure_public_id=NULL,secure_uid_hex=NULL,secure_key_state=NULL,secure_sdm_mode=NULL,secure_destination_kind=NULL,secure_previous_config=NULL,security_mode=?,security_status=?,security_key_reference=?,security_key_version=?,chip_uid_hash=? WHERE id=?").bind(previous.mode,unit.revoked_at&&previous.mode!=="STANDARD"?"REVOKED":previous.status,previous.reference??null,previous.version??null,previous.uidHash??null,unitId),
   audit(unitId,user.email,"secure424.metadata_removed",request)
  ]);
  return {message:"Secure metadata removed. The NFC unit, destination, permanent URL, QR and historical analytics remain. The physical chip was not changed. Its /s link needs registration to work again."};
 }
 if(action==="test"){
  return diagnoseSecure424(unit,String(raw.url||raw.tapUrl||""));
 }
 if(action!=="save")throw new Error("Choose a Secure 424 action.");
 if(["retired","transfer_pending"].includes(String(unit.status)))throw new Error("This unit cannot be registered in its current lifecycle state.");
 const publicId=String(raw.publicId||"").trim().toUpperCase(),uid=String(raw.uidHex||"").trim().toUpperCase(),kind=String(raw.destinationKind||"internal"),keyState=String(raw.keyState||"");
 if(!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(publicId))throw new Error("Public Secure ID must contain 3–40 letters, numbers, underscores or hyphens.");
 if(!/^[A-F0-9]{14}$/.test(uid))throw new Error("NTAG 424 UID must contain exactly 14 hexadecimal characters.");
 if(!["development","production"].includes(keyState))throw new Error("Choose Development or Production.");
 if(!["profile","experience","music","event","membership","product","internal"].includes(kind))throw new Error("Choose a destination type.");
 if(unit.secure_public_id&&unit.secure_public_id!==publicId)throw new Error("The public Secure ID is permanent once registered. Remove metadata explicitly before changing it.");
 if(unit.secure_uid_hex&&unit.secure_uid_hex!==uid)throw new Error("Use the same physical UID when editing. Use replacement controls for another tag.");
 if(unit.secure_public_id && unit.secure_key_state!==keyState && raw.confirm!==unit.serial_number)throw new Error("Type the unit serial number to change its Development/Production state.");
 const uidHash=createHash("sha256").update(Buffer.from(uid,"hex")).digest("hex");
 if(unit.nfc_uid&&/^[a-fA-F0-9]{14}$/.test(String(unit.nfc_uid))&&String(unit.nfc_uid).toUpperCase()!==uid)throw new Error("The recorded physical UID differs. Choose the correct existing unit or use replacement controls.");
 if(unit.security_status==="PROVISIONED"&&!unit.secure_public_id&&keyState==="development")throw new Error("A commissioned production unit cannot be switched to factory-key development registration.");
 if(unit.security_status==="PROVISIONED"&&unit.chip_uid_hash&&unit.chip_uid_hash!==uidHash)throw new Error("The commissioned UID cannot be changed by registration.");
 const conflict=await db.prepare("SELECT id FROM nfc_units WHERE id!=? AND (secure_public_id=? OR secure_uid_hex=? OR chip_uid_hash=?)").bind(unitId,publicId,uid,uidHash).first();if(conflict)throw new Error("That public ID or UID is registered to another NFC unit.");
 let requestedDestination=String(raw.destination||"").trim();
 if(requestedDestination.startsWith("https://")){
  const parsed=new URL(requestedDestination);
  if(parsed.username||parsed.password||!(["taplex.co","www.taplex.co"].includes(parsed.hostname)||parsed.origin===new URL(request.url).origin))throw new Error("Use a TapLex internal URL.");
  requestedDestination=parsed.pathname+parsed.search+parsed.hash;
 }
 const destination=validatedNfcDestination(requestedDestination,[]);
 if(!destination||!destination.startsWith("/")||/^\/(s|t|e)(\/|\?|$)/.test(destination))throw new Error("Choose a safe existing TapLex internal destination.");
 const path=new URL(destination,"https://taplex.co").pathname;
 let targetOwner:string|null=null;
 if(path.startsWith("/x/")){
  const object=await db.prepare("SELECT id,owner_user_id,experience_type FROM experiences WHERE slug=? AND status='published'").bind(path.slice(3)).first<{id:string;owner_user_id:string;experience_type:string}>();
  if(!object)throw new Error("Choose an existing published TapLex experience.");targetOwner=object.owner_user_id;
  if(kind!=="internal"&&kind!=="experience"&&object.experience_type!==kind)throw new Error("Choose an experience matching the destination type.");
 }else if(path.startsWith("/p/")){
  const object=await db.prepare("SELECT u.id FROM profiles p JOIN taplex_users u ON LOWER(u.email)=LOWER(p.owner_email) WHERE p.handle=? AND p.published=1").bind(path.slice(3)).first<{id:string}>();if(!object)throw new Error("Choose an existing published profile with a signed-in owner.");targetOwner=object.id;
 }else if(path.startsWith("/events/")){
  if(!await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=? AND status='active'").bind(path.slice(8)).first())throw new Error("Choose an active event.");
 }else if(path.startsWith("/m/")){
  if(!await db.prepare("SELECT id FROM membership_programs WHERE slug=? AND status='active' AND visibility='public'").bind(path.slice(3)).first())throw new Error("Choose an existing public membership program.");
 }else if(!["/order","/launch","/nfc-demo"].includes(path))throw new Error("Choose a published profile, experience, event, membership or existing TapLex page.");
 if(unit.owner_user_id&&targetOwner&&unit.owner_user_id!==targetOwner)throw new Error("That destination belongs to a different owner. Existing ownership cannot be changed by registration.");
 const ownerId=String(unit.owner_user_id||targetOwner||(await getOrCreateTaplexAccount(user)).id);
 const owner=await db.prepare("SELECT email FROM taplex_users WHERE id=?").bind(ownerId).first<{email:string}>();if(!owner)throw new Error("The destination owner account is unavailable.");
 if(unit.purchaser_email&&normalizeEmail(String(unit.purchaser_email))!==normalizeEmail(owner.email))throw new Error("This unit is reserved for another purchaser.");
 const destinationId=crypto.randomUUID(),now=new Date().toISOString();
 const previousConfig=unit.secure_previous_config||JSON.stringify({mode:unit.security_mode,status:unit.security_status,reference:unit.security_key_reference,version:unit.security_key_version,uidHash:unit.chip_uid_hash});
 const productionReady=keyState==="production"&&unit.security_status==="PROVISIONED"&&unit.security_key_reference&&unit.security_key_reference!=="development:runtime";
 const securityStatus=keyState==="development"?(unit.last_verified_at&&unit.secure_key_state==="development"?"DEV_VERIFIED":"DEV_REGISTERED"):(productionReady?"PROVISIONED":"NOT_CONFIGURED");
 const written=await db.batch([
  db.prepare("INSERT INTO nfc_destinations(id,public_token,owner_user_id,name,experience_type,internal_path,active,configuration_json,created_at,updated_at) VALUES(?,?,?,?,'internal_page',?,1,'{}',?,?)").bind(destinationId,createDestinationToken(),ownerId,`Secure ${publicId}`,destination,now,now),
  db.prepare(`UPDATE nfc_units SET secure_previous_config=?,secure_public_id=?,secure_uid_hex=?,secure_key_state=?,secure_sdm_mode='SDM',secure_destination_kind=?,chip_type='NTAG 424 DNA',security_mode='NTAG424DNA',security_status=?,
  chip_uid_hash=?,security_key_reference=?,security_key_version=?,destination_id=?,owner_user_id=?,experience_type='internal_page',
  status=CASE WHEN status IN ('inventory','unclaimed','draft') THEN 'active' ELSE status END,activated_at=COALESCE(activated_at,?),updated_at=? WHERE id=? AND owner_user_id IS ? AND status=? AND security_status=? AND purchaser_email IS ?`).bind(previousConfig,publicId,uid,keyState,kind,securityStatus,uidHash,keyState==="development"?"development:runtime":(productionReady?unit.security_key_reference:null),keyState==="development"?1:(productionReady?unit.security_key_version:null),destinationId,ownerId,now,now,unitId,unit.owner_user_id??null,unit.status,unit.security_status,unit.purchaser_email??null),
  audit(unitId,user.email,"secure424.registered",request)
 ]);
 if(!written[1]?.meta?.changes)throw new Error("This inventory unit changed during registration. Reload it and try again; its ownership and lifecycle were preserved.");
 return {message:keyState==="development"?"Secure 424 registered for development. Factory-key test only; not production secure. Your /s link works without rewriting the chip.":"Production metadata saved. Protected production keys and commissioning must verify before secure routing is enabled."};
}
function audit(unitId:string,email:string,action:string,request:Request){return requireDatabase().prepare("INSERT INTO nfc_audit_logs(id,unit_id,actor_email,actor_role,action,metadata_json,request_id) VALUES(?,?,?,'admin',?,'{}',?)").bind(crypto.randomUUID(),unitId,email,action,requestIdentifier(request));}
