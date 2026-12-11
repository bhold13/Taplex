import {getOrCreateTaplexAccount} from "@/lib/nfc";
import {ensureDatabaseSchema} from "@/lib/database";
import {requireDatabase} from "@/lib/runtime";
import {createDestinationToken,validatedNfcDestination,requestIdentifier} from "@/lib/nfc-core";
import {secure424Choices} from "@/lib/nfc-secure424-registration";

/** Existing registry, new per-unit destination pointer; never edits a shared experience. */
export async function saveAdminTagDestination(raw:Record<string,unknown>,email:string,request:Request){
 await ensureDatabaseSchema();const db=requireDatabase(),id=String(raw.unitId||"");
 const unit=await db.prepare("SELECT id,owner_user_id,destination_id,status,claim_token_hash,purchaser_email FROM nfc_units WHERE id=?").bind(id).first<{id:string;owner_user_id:string|null;destination_id:string|null;status:string;claim_token_hash:string|null;purchaser_email:string|null}>();
 if(!unit)throw new Error("Tag not found.");
 const activate=!unit.owner_user_id;
 if(activate&&(raw.activateForAdmin!==true||unit.claim_token_hash||unit.purchaser_email||!["inventory","draft"].includes(unit.status)))throw new Error("Only unassigned, unreserved inventory without a profile claim can be activated here. Confirm activation for your account.");
 const ownerId=unit.owner_user_id||(await getOrCreateTaplexAccount({email,displayName:email,fullName:email,authSource:"chatgpt"})).id;
 if(["retired","transfer_pending"].includes(unit.status))throw new Error("This unit cannot change destination in its current state.");
 if((raw.expectedDestinationId??null)!==unit.destination_id)throw new Error("This tag changed. Reload its current destination before saving.");
 let value=String(raw.destination||"").trim();
 if(value.startsWith("https://")){const u=new URL(value);if(!u.username&&!u.password&&["taplex.co","www.taplex.co"].includes(u.hostname))value=u.pathname+u.search+u.hash;}
 const destination=validatedNfcDestination(value,[]);
 if(!destination||/^\/(s|t|e)(\/|\?|$)/.test(destination))throw new Error("Choose a published TapLex destination or a public HTTPS website. Resolver loops and private pages are not allowed.");
 const internal=destination.startsWith("/"),path=internal?new URL(destination,"https://taplex.co").pathname:"";
 const choices=internal?(await secure424Choices()).destinations:[];
 const choice=choices.find(c=>new URL(c.url,"https://taplex.co").pathname===path);
 if(internal&&!choice&&!["/launch","/order","/nfc-demo"].includes(path))throw new Error("Choose an existing published destination from the list.");
 let targetOwner:string|null=null;
 if(path.startsWith("/x/")){targetOwner=(await db.prepare("SELECT owner_user_id FROM experiences WHERE slug=? AND status='published'").bind(path.slice(3)).first<{owner_user_id:string}>())?.owner_user_id||null;}
 if(path.startsWith("/p/")){targetOwner=(await db.prepare("SELECT u.id FROM profiles p JOIN taplex_users u ON LOWER(u.email)=LOWER(p.owner_email) WHERE p.handle=? AND p.published=1").bind(path.slice(3)).first<{id:string}>())?.id||null;}
 if(targetOwner&&targetOwner!==ownerId)throw new Error("Choose a destination belonging to this tag's existing owner. Use Transfer separately to change ownership.");
 const destinationId=crypto.randomUUID(),now=new Date().toISOString(),name=choice?.label|| (internal?"TapLex page":new URL(destination).hostname),kind=choice?.kind|| (internal?"internal":"external"),type=internal?"internal_page":"external_url";
 const result=await db.batch([
  db.prepare(`INSERT INTO nfc_destinations(id,public_token,owner_user_id,name,experience_type,internal_path,external_url,active,configuration_json,created_at,updated_at)
   SELECT ?,?,?, ?,?,?,?,1,'{}',?,? FROM nfc_units WHERE id=? AND owner_user_id IS ? AND destination_id IS ? AND status NOT IN ('retired','transfer_pending') AND purchaser_email IS ? AND claim_token_hash IS ? AND status=?`)
   .bind(destinationId,createDestinationToken(),ownerId,name,type,internal?destination:null,internal?null:destination,now,now,id,unit.owner_user_id,unit.destination_id,unit.purchaser_email,unit.claim_token_hash,unit.status),
  db.prepare(`UPDATE nfc_units SET destination_id=?,owner_user_id=?,status=CASE WHEN owner_user_id IS NULL THEN 'active' ELSE status END,activated_at=CASE WHEN owner_user_id IS NULL THEN COALESCE(activated_at,?) ELSE activated_at END,experience_type=?,secure_destination_kind=CASE WHEN secure_public_id IS NOT NULL THEN ? ELSE secure_destination_kind END,updated_at=?
   WHERE id=? AND owner_user_id IS ? AND destination_id IS ? AND status NOT IN ('retired','transfer_pending') AND purchaser_email IS ? AND claim_token_hash IS ? AND status=? AND EXISTS(SELECT 1 FROM nfc_destinations WHERE id=?)`)
   .bind(destinationId,ownerId,now,type,kind,now,id,unit.owner_user_id,unit.destination_id,unit.purchaser_email,unit.claim_token_hash,unit.status,destinationId),
  db.prepare(`INSERT INTO nfc_audit_logs(id,unit_id,actor_email,actor_role,action,metadata_json,request_id,created_at)
   SELECT ?,id,?,'admin','destination.updated',?,?,? FROM nfc_units WHERE id=? AND destination_id=?`)
   .bind(crypto.randomUUID(),email,JSON.stringify({destinationId}),requestIdentifier(request),now,id,destinationId)
 ]);
 if(!result[1]?.meta?.changes)throw new Error("This tag changed while saving. Reload it and try again.");
 return {message:"Destination saved for this tag. Its permanent link and physical sticker stay the same.",destination};
}
