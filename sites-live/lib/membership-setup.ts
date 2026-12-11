import { syncMembershipProducts } from "@/lib/membership-products";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";
import { createMembershipProgram, createMembershipTier } from "@/lib/memberships";

type Row = Record<string, any>;
const id = () => crypto.randomUUID();
const text = (v:unknown, max=140) => cleanSingleLine(v,max);
export function secureDestination(value: unknown) {
  const raw=String(value || "").trim();
  try { const u=new URL(raw); if(u.protocol==="https:" && !u.username && !u.password && u.hostname && !/[\u0000-\u0020]/.test(raw)) return u.href; } catch {}
  throw new Error("Use a complete HTTPS link without a username or password.");
}
export async function getMembershipSetup(programId:string) {
  await ensureDatabaseSchema(); const db=requireDatabase();
  const program=await db.prepare("SELECT * FROM membership_programs WHERE id=?").bind(programId).first<Row>();
  if(!program) throw new Error("Select an existing membership.");
  const [tiers,events,experiences,access,content,tags,sellers,members,sales]=await Promise.all([
    db.prepare("SELECT * FROM membership_tiers WHERE program_id=? ORDER BY sort_order").bind(programId).all<Row>(),
    db.prepare("SELECT id,event_code,event_name,status FROM event_nfc_events ORDER BY created_at DESC").all<Row>(),
    db.prepare("SELECT id,slug,title,experience_type,status FROM experiences ORDER BY updated_at DESC").all<Row>(),
    db.prepare("SELECT a.*,e.event_name,e.event_code,e.status FROM membership_event_access a JOIN event_nfc_events e ON e.id=a.event_id WHERE a.program_id=?").bind(programId).all<Row>(),
    db.prepare("SELECT l.*,e.title,e.slug,e.status FROM membership_content_links l JOIN experiences e ON e.id=l.experience_id WHERE l.program_id=?").bind(programId).all<Row>(),
    db.prepare("SELECT * FROM membership_program_tags WHERE program_id=? ORDER BY created_at DESC").bind(programId).all<Row>(),
    db.prepare("SELECT id,display_name,handle,stripe_payouts_status FROM profiles ORDER BY display_name").all<Row>(),
    db.prepare("SELECT id,member_name,email,tier_id,status FROM memberships WHERE program_id=? ORDER BY created_at DESC LIMIT 200").bind(programId).all<Row>(),
    db.prepare("SELECT id,email,status,amount_cents,fulfillment FROM membership_sales WHERE program_id=? ORDER BY created_at DESC LIMIT 200").bind(programId).all<Row>(),
  ]);
  const products=(await db.prepare("SELECT id,name,price_cents FROM products WHERE profile_id=? AND archived=0 AND product_type<>'membership'").bind(program.seller_profile_id||"").all<Row>()).results||[];
  const includedProducts=(await db.prepare("SELECT l.*,p.name FROM membership_product_links l JOIN products p ON p.id=l.product_id WHERE l.program_id=?").bind(programId).all<Row>()).results||[];
  return {products,includedProducts,program,tiers:tiers.results||[],events:events.results||[],experiences:experiences.results||[],access:access.results||[],content:content.results||[],tags:tags.results||[],sellers:sellers.results||[],members:members.results||[],sales:sales.results||[]};
}
export async function updateMembershipSetup(email:string, body:Row) {
  await ensureDatabaseSchema(); const db=requireDatabase();
  if(body.action==="create_program") return createMembershipProgram(email,{...body,status:"draft"});
  const programId=String(body.programId||"");
  const program=await db.prepare("SELECT * FROM membership_programs WHERE id=?").bind(programId).first<Row>();
  if(!program) throw new Error("Membership not found.");
  const tierId=body.tierId ? String(body.tierId) : null;
  if(tierId && !await db.prepare("SELECT id FROM membership_tiers WHERE id=? AND program_id=?").bind(tierId,programId).first()) throw new Error("That package does not belong to this membership.");
  if(body.action==="save_program"){
    if(body.visibility!==undefined&&!["public","private"].includes(body.visibility))throw new Error("Choose Public or Private visibility.");
    const name=text(body.name),brand=text(body.brandName); if(!name||!brand)throw new Error("Add a membership name and brand.");
    if(!["draft","active","inactive"].includes(body.status))throw new Error("Invalid membership status.");
    if(body.status==="active" && !await db.prepare("SELECT id FROM membership_tiers WHERE program_id=? LIMIT 1").bind(programId).first())throw new Error("Add at least one package before publishing.");
    const seller=await db.prepare("SELECT id FROM profiles WHERE id=?").bind(String(body.sellerProfileId||"")).first();
    if(!seller)throw new Error("Choose the client store that sells this membership.");
    await db.prepare("UPDATE membership_programs SET name=?,brand_name=?,description=?,status=?,seller_profile_id=?,automatic_tax=?,terms=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name,brand,text(body.description,800),body.status,body.sellerProfileId,body.automaticTax==="1"?1:0,String(body.terms||"").slice(0,5000),programId).run(); if(body.visibility!==undefined){await db.prepare("UPDATE membership_programs SET visibility=? WHERE id=?").bind(body.visibility,programId).run();}await syncMembershipProducts(programId); return {id:programId};
  }
  if(body.action==="save_tier"){
    if(!tierId) {const result=await createMembershipTier(body); await syncMembershipProducts(programId); return result;}
    const price=Math.round(Number(body.price)*100),name=text(body.name,60);
    if(!name||!Number.isSafeInteger(price)||price<0||price>100000000)throw new Error("Use a package name and valid price.");
    if(!["one_time","monthly","quarterly","yearly"].includes(body.billingType)||!["band","card","keychain","digital"].includes(body.physicalProduct))throw new Error("Invalid billing or product option.");
    await db.prepare("UPDATE membership_tiers SET name=?,price_cents=?,billing_type=?,physical_product=?,perks_json=? WHERE id=? AND program_id=?").bind(name,price,body.billingType,body.physicalProduct,JSON.stringify(String(body.perks||"").split("\n").map(v=>text(v)).filter(Boolean)),tierId,programId).run();await db.prepare("UPDATE membership_tiers SET description=?,status=? WHERE id=?").bind(text(body.description,600),body.status==="inactive"?"inactive":"available",tierId).run();await syncMembershipProducts(programId);return {id:tierId};
  }
  if(body.action==="link_event"||body.action==="create_event"){
    if(!tierId)throw new Error("Choose the package that receives this event.");
    if(!["general","priority","vip"].includes(body.entryType))throw new Error("Choose an entry type.");
    let eventId=String(body.eventId||"");const statements=[];
    if(body.action==="create_event"){
      const name=text(body.eventName);if(!name)throw new Error("Add an event name.");
      eventId=id(); const code="M"+eventId.replaceAll("-","").slice(0,15).toUpperCase();
      const date=(v:unknown)=>{if(!v)return null;const d=new Date(String(v));if(!Number.isFinite(+d))throw new Error("Invalid event date.");return d.toISOString()};
      const start=date(body.startDate),end=date(body.endDate);if(start&&end&&end<=start)throw new Error("End must be after start.");
      statements.push(db.prepare("INSERT INTO event_nfc_events (id,event_code,event_name,client_name,owner_user_id,status,start_date,end_date,default_destination) VALUES (?,?,?,?,?,'active',?,?,?)").bind(eventId,code,name,program.brand_name,program.owner_user_id,start,end,"/events/"+code));
    }else if(!await db.prepare("SELECT id FROM event_nfc_events WHERE id=?").bind(eventId).first())throw new Error("Choose an existing event.");
    statements.push(db.prepare("INSERT INTO membership_event_access (id,event_id,program_id,tier_id,entry_type) VALUES (?,?,?,?,?) ON CONFLICT(event_id,program_id,tier_id) DO UPDATE SET entry_type=excluded.entry_type").bind(id(),eventId,programId,tierId,body.entryType));
    await db.batch(statements);return {id:eventId};
  }
  if(body.action==="link_content"||body.action==="create_album"){
    let experienceId=String(body.experienceId||"");const statements=[];
    if(body.action==="create_album"){
      const title=text(body.title),url=secureDestination(body.url);if(!title)throw new Error("Add the album title.");
      const owner=await db.prepare("SELECT id FROM taplex_users WHERE email=?").bind(normalizeEmail(email)).first<{id:string}>();
      const ownerId=owner?.id||id();
      if(!owner)statements.push(db.prepare("INSERT INTO taplex_users (id,email,display_name) VALUES (?,?,?)").bind(ownerId,normalizeEmail(email),text(email)));
      experienceId=id();const slug="album-"+experienceId;
      statements.push(db.prepare("INSERT INTO experiences (id,owner_user_id,slug,title,experience_type,status,description,content_json,published_at) VALUES (?,?,?,?,'music','published',?,?,CURRENT_TIMESTAMP)").bind(experienceId,ownerId,slug,title,text(body.description,800),JSON.stringify({releaseName:title,releaseType:"album",primaryCtaLabel:"Listen to album",primaryCtaUrl:url,sections:[]})));
    }else if(!await db.prepare("SELECT id FROM experiences WHERE id=?").bind(experienceId).first())throw new Error("Choose an existing album or experience.");
    statements.push(db.prepare("INSERT INTO membership_content_links (id,program_id,experience_id,tier_id) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM membership_content_links WHERE program_id=? AND experience_id=? AND tier_id IS ?)").bind(id(),programId,experienceId,tierId,programId,experienceId,tierId));
    await db.batch(statements);return {id:experienceId};
  }
  if(body.action==="unlink_event"||body.action==="unlink_content"){
    const table=body.action==="unlink_event"?"membership_event_access":"membership_content_links";
    await db.prepare("DELETE FROM "+table+" WHERE id=? AND program_id=?").bind(String(body.linkId),programId).run();return {id:programId};
  }
  if(body.action==="assign_member_tag"){
    const memberId=String(body.memberId||""),eventCode=String(body.eventCode||"").trim().toUpperCase(),tagId=String(body.tagId||"").trim().toUpperCase();
    const member=await db.prepare("SELECT id,tier_id FROM memberships WHERE id=? AND program_id=?").bind(memberId,programId).first<Row>();if(!member)throw new Error("Choose a member in this program.");
    const tag=await db.prepare("SELECT id,event_id,membership_id FROM event_nfc_tags WHERE event_code=? AND tag_id=?").bind(eventCode,tagId).first<Row>();if(!tag)throw new Error("Create or connect this event tag in Link & NFC first.");
    if(tag.membership_id&&tag.membership_id!==memberId)throw new Error("This tag is already assigned to another member.");
    if(!await db.prepare("SELECT id FROM membership_event_access WHERE program_id=? AND event_id=? AND (tier_id=? OR tier_id IS NULL)").bind(programId,tag.event_id,member.tier_id).first())throw new Error("This member's tier has no access to that event.");
    const result=await db.prepare("UPDATE event_nfc_tags SET membership_id=? WHERE id=? AND (membership_id IS NULL OR membership_id=?)").bind(memberId,tag.id,memberId).run();if(!result.meta.changes)throw new Error("Tag assignment changed. Refresh and try again.");return {id:memberId};
  }
  if(body.action==="check_entry"){
    const eventCode=String(body.eventCode||"").trim().toUpperCase(),tagId=String(body.tagId||"").trim().toUpperCase(),checkId=id();
    const result=await db.prepare(`INSERT INTO membership_checkins(id,membership_id,event_id,tag_id,result,entry_type,staff_email)
    SELECT ?,m.id,e.id,t.tag_id,'allowed',a.entry_type,? FROM event_nfc_tags t JOIN event_nfc_events e ON e.id=t.event_id
    JOIN memberships m ON m.id=t.membership_id JOIN membership_programs p ON p.id=m.program_id JOIN membership_tiers tier ON tier.id=m.tier_id
    JOIN membership_event_access a ON a.event_id=e.id AND a.program_id=m.program_id AND (a.tier_id IS NULL OR a.tier_id=m.tier_id)
    WHERE t.event_code=? AND t.tag_id=? AND p.id=? AND t.status='active' AND e.status='active' AND m.status='active' AND p.status='active' AND tier.status='available'
    AND datetime(m.starts_at)<=datetime('now') AND (m.expires_at IS NULL OR datetime(m.expires_at)>datetime('now'))
    AND (e.start_date IS NULL OR datetime(e.start_date)<=datetime('now')) AND (e.end_date IS NULL OR datetime(e.end_date)>=datetime('now'))
    AND (a.reentry_allowed=1 OR (SELECT COUNT(*) FROM membership_checkins c WHERE c.membership_id=m.id AND c.event_id=e.id AND c.result='allowed')<a.max_entries)
    ORDER BY a.tier_id IS NOT NULL DESC LIMIT 1`).bind(checkId,normalizeEmail(email),eventCode,tagId,programId).run();
    if(!result.meta.changes)throw new Error("Entry not granted: check the assigned member, active dates, tier access, and previous check-in.");
    return {id:checkId,message:"Entry granted and recorded."};
  }
  if(body.action==="link_product"){
    const productId=String(body.productId||"");
    if(!await db.prepare("SELECT id FROM products WHERE id=? AND profile_id=? AND archived=0").bind(productId,program.seller_profile_id).first())throw new Error("Choose a product from this membership's seller store.");
    await db.prepare("INSERT OR IGNORE INTO membership_product_links(id,program_id,tier_id,product_id) VALUES(?,?,?,?)").bind(programId+":"+(tierId||"all")+":"+productId,programId,tierId,productId).run();return {id:productId};
  }
  if(body.action==="save_tag"){
    const label=text(body.label,80);if(!label)throw new Error("Give this tag a name, such as Gold display band.");
    let destination=String(body.destination||"home");
    if(destination!=="home"){
      const setup=await getMembershipSetup(programId);
      const allowed=[...setup.access.map((e:Row)=>"/events/"+e.event_code),...setup.content.map((e:Row)=>"/x/"+e.slug)];
      if(!allowed.includes(destination))destination=secureDestination(destination);
    }
    const token=body.token?String(body.token):"tlm_"+id().replaceAll("-","");
    if(body.token){const r=await db.prepare("UPDATE membership_program_tags SET label=?,destination=?,active=? WHERE token=? AND program_id=?").bind(label,destination,body.active===false?0:1,token,programId).run();if(!r.meta.changes)throw new Error("Tag not found.");}
    else await db.prepare("INSERT INTO membership_program_tags (token,program_id,label,destination) VALUES (?,?,?,?)").bind(token,programId,label,destination).run();
    return {token,url:"https://taplex.co/x/"+token};
  }
  throw new Error("Unknown setup action.");
}
