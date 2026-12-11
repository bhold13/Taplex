import { getProfileContactSettings, saveProfileContactSettings } from "@/lib/profile-contacts";
import { safeExperienceLink } from "@/lib/experience-links";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { saveExperience, getOwnerExperience } from "@/lib/experiences";
import { createMembershipProgram } from "@/lib/memberships";
import { createEventNfcEvent, createEventNfcTag, updateEventTag } from "@/lib/event-nfc";
import { saveOwnerAsset } from "@/lib/assets";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";
import { saveOwnerNfcDestination } from "@/lib/nfc-experiences";
import { isConfiguredAdmin } from "@/lib/admin";
import { manageProjectResource } from "@/lib/project-resources";
import { getOrCreateProfile } from "@/lib/profiles";

type Row=Record<string,any>;
const targets:Record<string,[string,string]>={event:["event_nfc_events","event_id"],membership:["membership_programs","program_id"],product:["products","product_id"],booking:["bookable_assets","asset_id"],store:["profiles","profile_id"],experience:["experiences","linked_experience_id"],tag:["event_nfc_tags","tag_id"],unit:["nfc_units","unit_id"]};
export const experienceDestination=safeExperienceLink;
async function projectReview(id:string){
 const db=requireDatabase();
 const experience=await db.prepare("SELECT e.*,u.email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(id).first<Row>();
 if(!experience)throw new Error("Experience not found.");
 const path="/x/"+experience.slug;
 const dependencies:string[]=[];
 const checks:[string,string,unknown[]][]=[
  ["connected resources","SELECT COUNT(*) total FROM experience_connections WHERE experience_id=? OR linked_experience_id=?",[id,id]],
  ["membership access links","SELECT COUNT(*) total FROM membership_content_links WHERE experience_id=?",[id]],
  ["booking assets","SELECT COUNT(*) total FROM bookable_assets WHERE experience_id=?",[id]],
  ["setup resolvers","SELECT COUNT(*) total FROM setup_taps WHERE experience_id=?",[id]],
  ["inventory schedules","SELECT COUNT(*) total FROM nfc_schedule_rules WHERE destination_experience_id=?",[id]],
  ["inventory destinations","SELECT COUNT(*) total FROM nfc_destinations d WHERE d.internal_path=? AND EXISTS(SELECT 1 FROM nfc_units u WHERE u.destination_id=d.id)",[path]],
  ["event tag destinations","SELECT COUNT(*) total FROM event_nfc_tags WHERE destination_url IN (?,?)",[path,"https://taplex.co"+path]],
  ["event default destinations","SELECT COUNT(*) total FROM event_nfc_events WHERE default_destination IN (?,?)",[path,"https://taplex.co"+path]],
 ];
 await Promise.all(checks.map(async([label,sql,args])=>{const row=await db.prepare(sql).bind(...args).first<{total:number}>();if(row?.total)dependencies.push(`${row.total} ${label}`)}));
 const errors:string[]=[],warnings:string[]=[];
 const programs=(await db.prepare("SELECT p.*,s.owner_email,s.published seller_published,s.stripe_payouts_status,s.stripe_connected_account_id FROM membership_programs p JOIN experience_connections c ON c.program_id=p.id LEFT JOIN profiles s ON s.id=p.seller_profile_id WHERE c.experience_id=?").bind(id).all<Row>()).results||[];
 const stripe:Row[]=[];
 for(const p of programs){
  const tiers=(await db.prepare("SELECT * FROM membership_tiers WHERE program_id=? AND status='available'").bind(p.id).all<Row>()).results||[];
  if(p.status!=="draft"&&p.status!=="active")continue;
  if(!p.seller_profile_id||String(p.owner_email).toLowerCase()!==String(experience.email).toLowerCase())errors.push(`${p.name}: choose this project's owner store.`);
  if(!tiers.length)errors.push(`${p.name}: add an available membership tier.`);
  const paid=tiers.some(t=>t.price_cents>0);
  const ready=Boolean(p.seller_published&&(isConfiguredAdmin(p.owner_email||"")||(p.stripe_connected_account_id&&p.stripe_payouts_status==="active")));
  if(paid&&!ready)warnings.push(`${p.name}: checkout stays unavailable until the seller publishes their store and finishes payout setup.`);
  stripe.push({name:p.name,paid,ready,configuration:"Existing Stripe Checkout creates price configuration at purchase",tiers:tiers.map(t=>({name:t.name,priceCents:t.price_cents,productId:t.product_id}))});
 }
 const invalidProducts=(await db.prepare(`SELECT c.id connection_id,p.id product_id,p.name,p.store_scope,
   s.display_name store_name,s.owner_email store_owner
   FROM experience_connections c
   JOIN products p ON p.id=c.product_id
   LEFT JOIN profiles s ON s.id=p.profile_id
   WHERE c.experience_id=? AND (s.id IS NULL OR LOWER(s.owner_email)<>LOWER(?) OR p.store_scope<>'client')
   ORDER BY p.name`).bind(id,experience.email).all<Row>()).results||[];
 if(invalidProducts.length)errors.push(`${invalidProducts.length} connected product${invalidProducts.length===1?"":"s"} belong to another store. Review the named product below, then disconnect it to publish.`);
 return {errors,warnings,dependencies,stripe,invalidProducts};
}
async function ownerEmail(profileId:unknown,fallback:string){const db=requireDatabase();if(!profileId)return normalizeEmail(fallback);const p=await db.prepare("SELECT owner_email FROM profiles WHERE id=?").bind(String(profileId)).first<{owner_email:string}>();if(!p)throw new Error("Choose an existing owner store.");return normalizeEmail(p.owner_email)}
async function ensureOwner(email:string){const db=requireDatabase();await db.prepare("INSERT OR IGNORE INTO taplex_users(id,email,display_name) VALUES(?,?,?)").bind(crypto.randomUUID(),email,email).run()}
export async function workspaceData(id=""){
 await ensureDatabaseSchema();const db=requireDatabase();

 const queries={batches:"SELECT id,batch_number,product_type,status FROM nfc_batches ORDER BY created_at DESC",experiences:"SELECT e.*,u.email owner_email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id ORDER BY e.updated_at DESC",events:"SELECT * FROM event_nfc_events ORDER BY created_at DESC",programs:"SELECT * FROM membership_programs ORDER BY created_at DESC",products:"SELECT * FROM products ORDER BY name",stores:"SELECT id,owner_email,handle,display_name,stripe_payouts_status FROM profiles ORDER BY display_name",assets:"SELECT * FROM bookable_assets ORDER BY name",tags:"SELECT id,event_id,event_code,tag_id,status,destination_url,tap_count FROM event_nfc_tags ORDER BY event_code,tag_id",units:"SELECT id,serial_number,resolver_token,status,owner_user_id,destination_id,tap_count FROM nfc_units WHERE status NOT IN ('retired','transfer_pending') ORDER BY created_at DESC LIMIT 300"};
 const data:Row={};await Promise.all(Object.entries(queries).map(async([key,sql])=>{data[key]=(await db.prepare(sql).all()).results||[]}));
 data.membershipConnections=(await db.prepare("SELECT c.program_id,e.id experience_id,e.title FROM experience_connections c JOIN experiences e ON e.id=c.experience_id WHERE c.program_id IS NOT NULL").all()).results||[];
 data.connections=id?(await db.prepare("SELECT * FROM experience_connections WHERE experience_id=?").bind(id).all()).results||[]:[];
 if(id){const e=data.experiences.find((e:Row)=>e.id===id);if(!e)throw new Error("Experience not found.");data.experience=await getOwnerExperience(e.owner_email,id);data.ownerEmail=e.owner_email;
 data.isTaplexOwnerProject=isConfiguredAdmin(e.owner_email);
 data.bookings=(await db.prepare("SELECT b.id,b.asset_id,b.reservation_number,b.start_at,b.end_at,b.status,a.name FROM asset_bookings b JOIN bookable_assets a ON a.id=b.asset_id WHERE a.experience_id=? OR a.id IN (SELECT asset_id FROM experience_connections WHERE experience_id=?) ORDER BY b.start_at DESC LIMIT 100").bind(id,id).all()).results||[];
 data.review=await projectReview(id);
 }
 return data;
}
async function connect(experienceId:string,kind:string,targetId:string){
 const target=targets[kind];if(!target)throw new Error("Unknown connection type.");const db=requireDatabase();
 if(!await db.prepare(`SELECT id FROM ${target[0]} WHERE id=?`).bind(targetId).first())throw new Error("Selected item no longer exists.");
 if(kind==="experience"&&experienceId===targetId)throw new Error("An experience cannot connect to itself.");
 if(kind==="product"||kind==="store"){
  const check=kind==="product"?"SELECT p.id FROM products p JOIN profiles s ON s.id=p.profile_id JOIN taplex_users u ON LOWER(u.email)=LOWER(s.owner_email) JOIN experiences e ON e.owner_user_id=u.id WHERE p.id=? AND e.id=?":"SELECT s.id FROM profiles s JOIN taplex_users u ON LOWER(u.email)=LOWER(s.owner_email) JOIN experiences e ON e.owner_user_id=u.id WHERE s.id=? AND e.id=?";
  if(!await db.prepare(check).bind(targetId,experienceId).first())throw new Error("Choose a store or product belonging to this experience's owner.");
 }
 await db.prepare(`INSERT OR IGNORE INTO experience_connections(id,experience_id,${target[1]}) VALUES(?,?,?)`).bind(experienceId+":"+kind+":"+targetId,experienceId,targetId).run();
}
async function publishConnected(id:string){
 const db=requireDatabase();
 const review=await projectReview(id);if(review.errors.length)throw new Error(review.errors.join(" "));
 const programs=(await db.prepare("SELECT p.* FROM membership_programs p JOIN experience_connections c ON c.program_id=p.id WHERE c.experience_id=? AND p.status='draft'").bind(id).all<Row>()).results||[];
 for(const p of programs){if(!p.seller_profile_id)throw new Error("Choose the membership seller before publishing.");if(!await db.prepare("SELECT id FROM membership_tiers WHERE program_id=? AND status='available' LIMIT 1").bind(p.id).first())throw new Error("Add an active membership package before publishing.");}
 await db.batch([
  db.prepare("UPDATE experiences SET status='published',published_at=COALESCE(published_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(id),
  db.prepare("UPDATE event_nfc_events SET status='active',updated_at=CURRENT_TIMESTAMP WHERE status='draft' AND id IN (SELECT event_id FROM experience_connections WHERE experience_id=?)").bind(id),
  db.prepare("UPDATE products SET active=1,updated_at=CURRENT_TIMESTAMP WHERE archived=0 AND id IN (SELECT product_id FROM experience_connections WHERE experience_id=?)").bind(id),
  db.prepare("UPDATE bookable_assets SET status='available',updated_at=CURRENT_TIMESTAMP WHERE status='draft' AND id IN (SELECT asset_id FROM experience_connections WHERE experience_id=?)").bind(id),
  ...programs.flatMap(p=>[db.prepare("UPDATE membership_programs SET status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(p.id),db.prepare("UPDATE products SET active=1 WHERE id IN (SELECT product_id FROM membership_tiers WHERE program_id=? AND status='available')").bind(p.id)])
 ]);
}
export async function mutateWorkspace(actorEmail:string,b:Row,request:Request){
 if(!isConfiguredAdmin(actorEmail))throw new Error("Owner access required.");
 await ensureDatabaseSchema();const db=requireDatabase();
 if(b.action==="manage_resource"){
  if(!["membership","event","booking"].includes(String(b.kind))||!["inspect","archive","restore","delete"].includes(String(b.operation)))throw new Error("Choose a supported management action.");
  return manageProjectResource("",b);
 }
 if(b.action==="save"){
  const existing=b.id?await db.prepare("SELECT e.*,u.email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(String(b.id)).first<Row>():null;
  if(b.id&&!existing)throw new Error("Experience not found.");
  const requestedEmail=normalizeEmail(String(b.ownerEmail||actorEmail));
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail))throw new Error("Enter a valid client owner email.");
  const email=existing?.email||await ownerEmail(b.profileId,requestedEmail);await ensureOwner(email);
  const content={...b.content};
  const result=await saveExperience(email,{...b,content,status:b.status==="published"?(existing?.status||"draft"):(b.status||"draft")});await db.prepare("UPDATE experiences SET visibility=? WHERE id=?").bind(b.visibility==="private"?"private":"public",result!.id).run();if(b.status==="published")await publishConnected(result!.id);return {id:result!.id,experience:await getOwnerExperience(email,result!.id)};
 }
 const id=String(b.id||"");const current=await db.prepare("SELECT e.*,u.email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(id).first<Row>();if(!current)throw new Error("Experience not found.");
 if(b.action==="resource")return manageProjectResource(id,b);
 if(b.action==="create_store"){
  const profile=await getOrCreateProfile({email:current.email,displayName:current.subtitle||current.title,fullName:current.subtitle||current.title,authSource:"chatgpt"});
  await connect(id,"store",profile.id);return {id};
 }
 if(b.action==="status"){
  if(!["published","draft","archived"].includes(b.status))throw new Error("Invalid status.");
  if(b.status==="published"){await publishConnected(id);return {id};}
  await db.prepare("UPDATE experiences SET status=?,published_at=CASE WHEN ?='published' THEN COALESCE(published_at,CURRENT_TIMESTAMP) ELSE published_at END,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(b.status,b.status,id).run();return {id};
 }
 if(b.action==="delete"){
  if(b.confirmation!==current.title)throw new Error("Type the exact project name to confirm permanent deletion.");
  const review=await projectReview(id);
  if(review.dependencies.length)throw new Error("This experience still has dependencies. Disconnect or update them first: "+review.dependencies.join(", "));
  // The conditional delete repeats dependency checks at write time to avoid a stale review.
  const result=await db.prepare(`DELETE FROM experiences WHERE id=? AND title=?
   AND NOT EXISTS(SELECT 1 FROM experience_connections WHERE experience_id=? OR linked_experience_id=?)
   AND NOT EXISTS(SELECT 1 FROM membership_content_links WHERE experience_id=?)
   AND NOT EXISTS(SELECT 1 FROM bookable_assets WHERE experience_id=?)
   AND NOT EXISTS(SELECT 1 FROM setup_taps WHERE experience_id=?)
   AND NOT EXISTS(SELECT 1 FROM nfc_schedule_rules WHERE destination_experience_id=?)
   AND NOT EXISTS(SELECT 1 FROM nfc_destinations d WHERE d.internal_path=? AND EXISTS(SELECT 1 FROM nfc_units u WHERE u.destination_id=d.id))
   AND NOT EXISTS(SELECT 1 FROM event_nfc_tags WHERE destination_url IN (?,?))
   AND NOT EXISTS(SELECT 1 FROM event_nfc_events WHERE default_destination IN (?,?))`).bind(id,current.title,id,id,id,id,id,id,"/x/"+current.slug,"/x/"+current.slug,"https://taplex.co/x/"+current.slug,"/x/"+current.slug,"https://taplex.co/x/"+current.slug).run();
  if(!result.meta.changes)throw new Error("Dependencies changed. Refresh and review before deleting.");
  return {deleted:true};
 }
 if(b.action==="duplicate"){
  const source=await getOwnerExperience(current.email,id);const result=await saveExperience(current.email,{...source,id:undefined,slug:undefined,title:source!.title+" copy",status:"draft"});
  const rows=(await db.prepare("SELECT * FROM experience_connections WHERE experience_id=? AND tag_id IS NULL AND unit_id IS NULL").bind(id).all<Row>()).results||[];
  for(const row of rows)for(const[kind,[,column]]of Object.entries(targets))if(row[column])await connect(result!.id,kind,row[column]);return {id:result!.id};
 }
 if(b.action==="connect"){await connect(id,String(b.kind),String(b.targetId));return {id}}
 if(b.action==="disconnect"){await db.prepare("DELETE FROM experience_connections WHERE id=? AND experience_id=?").bind(String(b.connectionId),id).run();return {id}}
 if(b.action==="disconnect_invalid_products"){
  const invalid=(await projectReview(id)).invalidProducts||[];
  if(invalid.length)await db.batch(invalid.map((p:Row)=>db.prepare("DELETE FROM experience_connections WHERE id=? AND experience_id=?").bind(p.connection_id,id)));
  return {id,disconnectedProducts:invalid.map((p:Row)=>p.name)};
 }
 if(b.action==="connect_my_store_products"){
  if(!isConfiguredAdmin(current.email))throw new Error("For client projects, create the product inside that client's store instead.");
  const profile=await getOrCreateProfile({email:current.email,displayName:current.subtitle||current.title,fullName:current.subtitle||current.title,authSource:"chatgpt"});
  const invalid=(await projectReview(id)).invalidProducts||[];
  const movable=invalid.filter((p:Row)=>!p.store_owner);
  if(!movable.length)throw new Error("This product already belongs to another store. Disconnect it instead of moving it.");
  await db.batch([
   ...movable.map((p:Row)=>db.prepare("UPDATE products SET profile_id=?,store_scope='client',updated_at=CURRENT_TIMESTAMP WHERE id=? AND profile_id IS NULL").bind(profile.id,p.product_id)),
   db.prepare("INSERT OR IGNORE INTO experience_connections(id,experience_id,profile_id) VALUES(?,?,?)").bind(id+":store:"+profile.id,id,profile.id)
  ]);
  return {id,connectedStore:profile.displayName,movedProducts:movable.map((p:Row)=>p.name)};
 }
 if(b.action==="create_event"){
  const prior=await db.prepare("SELECT event_id FROM experience_connections WHERE experience_id=? AND event_id IS NOT NULL LIMIT 1").bind(id).first<Row>();
  if(prior)throw new Error("This experience already has an event. Manage that event or connect another existing event.");
  let code=cleanSingleLine(b.eventCode,24).toUpperCase();
  if(!code){const base=(String(current.subtitle||current.title).replace(/[^a-z0-9]/gi,"").slice(0,14)||"EVENT").toUpperCase()+new Date().getUTCFullYear().toString().slice(-2);code=base;let suffix=1;while(await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=?").bind(code).first()){code=base+String(++suffix)}}
  const event=await createEventNfcEvent(current.email,{eventCode:code,eventName:current.title,clientName:current.subtitle||current.title,startDate:current.start_date,endDate:current.end_date,status:current.status==="published"?"active":"draft",defaultDestination:"/x/"+current.slug},request);
  await connect(id,"event",event.id);return {id,eventCode:code};
 }
 if(b.action==="event_status"){
  const eventId=String(b.eventId||"");if(!await db.prepare("SELECT id FROM experience_connections WHERE experience_id=? AND event_id=?").bind(id,eventId).first())throw new Error("Connect this event first.");
  if(!["active","draft","inactive"].includes(b.status))throw new Error("Invalid event status.");
  await db.prepare("UPDATE event_nfc_events SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(b.status,eventId).run();return {id};
 }
 if(b.action==="create_membership"){
  const prior=await db.prepare("SELECT program_id FROM experience_connections WHERE experience_id=? AND program_id IS NOT NULL LIMIT 1").bind(id).first<Row>();if(prior)return {id,programId:prior.program_id};
  const program=await createMembershipProgram(current.email,{name:current.title,brandName:current.subtitle||current.title,description:current.description,status:"draft"});
  const profile=await db.prepare("SELECT id FROM profiles WHERE LOWER(owner_email)=LOWER(?)").bind(current.email).first<Row>();
  if(profile)await db.prepare("UPDATE membership_programs SET seller_profile_id=? WHERE id=?").bind(profile.id,program.id).run();
  await connect(id,"membership",program.id);return {id,programId:program.id};
 }
 if(b.action==="connect_contact"){
  const p=await db.prepare("SELECT id,display_name FROM profiles WHERE LOWER(owner_email)=LOWER(?)").bind(current.email).first<Row>();if(!p)throw new Error("The experience owner needs a profile for contact collection.");
  const settings=await getProfileContactSettings(p.id,true);await saveProfileContactSettings(p.id,current.email,p.display_name,{...settings,enabled:true});await connect(id,"store",p.id);
  const content=JSON.parse(current.content_json||"{}");content.contactCapture=true;
  await db.prepare("UPDATE experiences SET content_json=? WHERE id=?").bind(JSON.stringify(content),id).run();return {id};
 }
 if(b.action==="create_product"){
  const profile=await getOrCreateProfile({email:current.email,displayName:current.subtitle||current.title,fullName:current.subtitle||current.title,authSource:"chatgpt"});
  const name=cleanSingleLine(b.name||current.title,140),price=Math.round(Number(b.price)*100);if(!name||!Number.isSafeInteger(price)||price<100||price>1000000)throw new Error("Add a name and price between $1 and $10,000.");
  const pid=crypto.randomUUID();await db.prepare("INSERT INTO products(id,profile_id,store_scope,name,slug,description,price_cents,product_type,requires_shipping,active) VALUES(?,?,'client',?,?,?,?,?,?,0)").bind(pid,profile.id,name,"product-"+pid,current.description,price,b.digital?"digital":"physical",b.digital?0:1).run();await connect(id,"product",pid);await connect(id,"store",profile.id);return {id};
 }
 if(b.action==="create_booking"){
  const asset=await saveOwnerAsset(current.email,{name:current.title,description:current.description,experienceId:id,status:"draft",hourlyRate:b.hourlyRate,photoUrl:current.hero_image,location:b.location,timezone:b.timezone||"America/Los_Angeles",days:b.days||[1,2,3,4,5],startTime:b.startTime||"09:00",endTime:b.endTime||"17:00"});await connect(id,"booking",asset!.id);return {id};
 }
 if(b.action==="save_tag"){
  const eventCode=String(b.eventCode||"");const event=await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=?").bind(eventCode).first<Row>();
  if(!event)throw new Error("Choose an existing event code or create the event first.");
  const destination=b.destinationUrl?experienceDestination(b.destinationUrl):"/x/"+current.slug;
  const tagId=String(b.tagId||"").trim().toUpperCase();let tag=await db.prepare("SELECT id FROM event_nfc_tags WHERE event_code=? AND tag_id=?").bind(eventCode,tagId).first<Row>();
  if(tag){await updateEventTag(actorEmail,eventCode,tagId,{destinationUrl:destination,status:b.status||"active"},request)}
  else tag=await createEventNfcTag(actorEmail,{eventCode,tagId,tagType:b.tagType||"attendee",destinationUrl:destination,status:"active"},request);
  // A tag has one current management association, its physical resolver never changes.
  await db.prepare("DELETE FROM experience_connections WHERE tag_id=? AND experience_id<>?").bind(tag!.id,id).run();await connect(id,"tag",tag!.id);await connect(id,"event",event.id);return {id,resolverUrl:"https://taplex.co/e/"+eventCode+"/"+tagId};
 }
 if(b.action==="assign_unit"){
  const unitId=String(b.unitId||"");const unit=await db.prepare("SELECT n.id,u.email FROM nfc_units n JOIN taplex_users u ON u.id=n.owner_user_id WHERE n.id=?").bind(unitId).first<Row>();if(!unit)throw new Error("Claim this inventory tag first using the existing claim flow.");
  await saveOwnerNfcDestination(unitId,unit.email,{experienceType:"internal_page",name:current.title,destination:"/x/"+current.slug},request);
  await db.prepare("DELETE FROM experience_connections WHERE unit_id=? AND experience_id<>?").bind(unitId,id).run();await connect(id,"unit",unitId);return {id};
 }
 throw new Error("Unknown experience action.");
}
