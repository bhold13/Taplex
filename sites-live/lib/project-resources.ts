import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine } from "@/lib/security";
import { validatedEventDestination } from "@/lib/event-nfc";
import { syncMembershipProducts } from "@/lib/membership-products";

const resources = {
 event: {table:"event_nfc_events",column:"event_id",name:"event_name",archive:"inactive",restore:"draft"},
 product: {table:"products",column:"product_id",name:"name",archive:"",restore:""},
 membership: {table:"membership_programs",column:"program_id",name:"name",archive:"inactive",restore:"draft"},
 booking: {table:"bookable_assets",column:"asset_id",name:"name",archive:"offline",restore:"draft"},
} as const;
type Row=Record<string,unknown>;

export async function manageProjectResource(projectId:string,body:Row){
 const kind=String(body.kind) as keyof typeof resources, config=resources[kind];
 if(!config)throw new Error("Manage this resource with its existing TapLex tool.");
 const db=requireDatabase(),resourceId=String(body.resourceId||"");
 const row=projectId?await db.prepare(`SELECT r.* FROM ${config.table} r JOIN experience_connections c ON c.${config.column}=r.id WHERE c.experience_id=? AND r.id=?`).bind(projectId,resourceId).first<Row>():await db.prepare(`SELECT * FROM ${config.table} WHERE id=?`).bind(resourceId).first<Row>();
 if(!row)throw new Error("Connect this resource to the project first.");
 const other=await db.prepare(`SELECT COUNT(*) total FROM experience_connections WHERE ${config.column}=? AND experience_id<>?`).bind(resourceId,projectId).first<{total:number}>();
 if(projectId && other?.total && body.operation!=="inspect")throw new Error(`This resource is shared with ${other.total} other projects. Disconnect it here or manage the shared record in its existing tool.`);
 if(kind==="product"){
  const owner=await db.prepare("SELECT p.id FROM products p JOIN profiles s ON s.id=p.profile_id JOIN taplex_users u ON LOWER(u.email)=LOWER(s.owner_email) JOIN experiences e ON e.owner_user_id=u.id WHERE p.id=? AND e.id=? AND p.store_scope='client'").bind(resourceId,projectId).first();
  if(!owner)throw new Error("This product belongs to another store.");
  const tier=await db.prepare("SELECT id FROM membership_tiers WHERE product_id=?").bind(resourceId).first();
  if(tier)throw new Error("Manage this membership product through its membership tier.");
 }
 if(body.operation==="archive"||body.operation==="restore"){
  if(kind==="product")await db.prepare("UPDATE products SET archived=?,active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(body.operation==="archive"?1:0,resourceId).run();
  else await db.prepare(`UPDATE ${config.table} SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(body.operation==="archive"?config.archive:config.restore,resourceId).run();
  if(kind==="membership")await syncMembershipProducts(resourceId);
  return {id:projectId};
 }
 if(body.operation==="edit"){
  const name=cleanSingleLine(body.name,120);if(!name)throw new Error("A name is required.");
  if(kind==="event"){
   const date=(value:unknown)=>{if(!value)return null;const d=new Date(String(value));if(!Number.isFinite(+d))throw new Error("Use valid event dates.");return d.toISOString()};
   const start=date(body.startDate),end=date(body.endDate),destination=validatedEventDestination(body.destination);
   if(start&&end&&end<=start)throw new Error("Event end must follow its start.");
   if(!destination)throw new Error("Choose an approved event destination.");
   await db.prepare("UPDATE event_nfc_events SET event_name=?,client_name=?,start_date=?,end_date=?,default_destination=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name,cleanSingleLine(body.clientName,120),start,end,destination,resourceId).run();
  }else if(kind==="product"){
   const price=Math.round(Number(body.price)*100);if(!Number.isSafeInteger(price)||price<100||price>1000000)throw new Error("Price must be between $1 and $10,000.");
   await db.prepare("UPDATE products SET name=?,description=?,price_cents=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name,cleanSingleLine(body.description,4000),price,resourceId).run();
  }else if(kind==="booking"){
   const rate=Math.round(Number(body.price)*100);if(!Number.isSafeInteger(rate)||rate<100)throw new Error("Hourly rate must be at least $1.");
   await db.prepare("UPDATE bookable_assets SET name=?,description=?,hourly_rate_cents=?,location=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(name,cleanSingleLine(body.description,2000),rate,cleanSingleLine(body.location,300),resourceId).run();
  }else throw new Error("Edit membership details and tiers in Membership / Access.");
  return {id:projectId};
 }
 if(body.operation==="duplicate"&&kind!=="product"){
  const copy=crypto.randomUUID(),columns=Object.keys(row).filter(key=>/^[a-z_]+$/.test(key));
  const values:Row={...row,id:copy,[config.name]:row[config.name]+" copy",created_at:new Date().toISOString(),updated_at:new Date().toISOString(),status:"draft"};
  if("slug" in row)values.slug=kind+"-"+copy;
  if(kind==="event")values.event_code="E"+copy.replaceAll("-","").slice(0,15).toUpperCase();
  const statements=[db.prepare(`INSERT INTO ${config.table}(${columns.join(",")}) VALUES(${columns.map(()=>"?").join(",")})`).bind(...columns.map(key=>values[key])),db.prepare(`INSERT INTO experience_connections(id,experience_id,${config.column}) VALUES(?,?,?)`).bind(projectId+":"+kind+":"+copy,projectId,copy)];
  if(kind==="booking"){
   const rules=(await db.prepare("SELECT * FROM asset_availability_rules WHERE asset_id=?").bind(resourceId).all<Row>()).results||[];
   for(const rule of rules)statements.push(db.prepare("INSERT INTO asset_availability_rules(id,asset_id,day_of_week,start_time,end_time,enabled) VALUES(?,?,?,?,?,?)").bind(crypto.randomUUID(),copy,rule.day_of_week,rule.start_time,rule.end_time,rule.enabled));
  }
  if(kind==="membership"){
   const tiers=(await db.prepare("SELECT * FROM membership_tiers WHERE program_id=?").bind(resourceId).all<Row>()).results||[];
   for(const tier of tiers){const keys=Object.keys(tier).filter(key=>/^[a-z_]+$/.test(key));const next:Row={...tier,id:crypto.randomUUID(),program_id:copy,product_id:null};statements.push(db.prepare(`INSERT INTO membership_tiers(${keys.join(",")}) VALUES(${keys.map(()=>"?").join(",")})`).bind(...keys.map(key=>next[key])))}
  }
  await db.batch(statements);if(kind==="membership")await syncMembershipProducts(copy);
  return {id:projectId};
 }
 if(body.operation==="duplicate"&&kind==="product"){
  const copy=crypto.randomUUID();
  await db.batch([
   db.prepare("INSERT INTO products(id,profile_id,store_scope,name,slug,description,price_cents,product_type,requires_shipping,active) SELECT ?,profile_id,store_scope,name||' copy',?,description,price_cents,product_type,requires_shipping,0 FROM products WHERE id=?").bind(copy,"product-"+copy,resourceId),
   db.prepare("INSERT INTO experience_connections(id,experience_id,product_id) VALUES(?,?,?)").bind(projectId+":product:"+copy,projectId,copy),
  ]);return {id:projectId};
 }
 if(body.operation==="inspect"||body.operation==="delete"){
  const dependencies:string[]=[];
  const path=kind==="event"?"/events/"+row.event_code:kind==="membership"?"/m/"+row.slug:kind==="booking"?"/book/"+row.slug:"";
  const urlReferences:[string,string,string][]=[
   ["nfc_destinations","internal_path","inventory destinations"],
   ["event_nfc_tags","destination_url","event tag destinations"],
   ["event_nfc_events","default_destination","event default destinations"],
   ["nfc_schedule_rules","destination_url","scheduled destinations"],
  ];
  if(path)for(const [table,column,label]of urlReferences){const count=await db.prepare(`SELECT COUNT(*) total FROM ${table} WHERE ${column} IN (?,?)`).bind(path,"https://taplex.co"+path).first<{total:number}>();if(count?.total)dependencies.push(`${count.total} ${label}`)}
  // Inspect all declared relationships, including future schema additions, before a destructive action.
  const tables=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all<{name:string}>()).results||[];
  for(const {name} of tables){
   if(!/^[a-z_]+$/.test(name))continue;
   const foreignKeys=(await db.prepare(`PRAGMA foreign_key_list(${name})`).all<Row>()).results||[];
   for(const fk of foreignKeys.filter(f=>f.table===config.table&&/^[a-z_]+$/.test(String(f.from)))){
    const count=await db.prepare(`SELECT COUNT(*) total FROM ${name} WHERE ${fk.from}=?${name==="experience_connections"?" AND experience_id<>?":""}`).bind(...(name==="experience_connections"?[resourceId,projectId]:[resourceId])).first<{total:number}>();
    if(count?.total)dependencies.push(`${count.total} ${name.replaceAll("_"," ")}`);
   }
  }
  if(kind==="event"){
   const taps=await db.prepare("SELECT COUNT(*) total FROM event_nfc_taps WHERE event_id=?").bind(resourceId).first<{total:number}>();if(taps?.total)dependencies.push(`${taps.total} historical taps`);
  }
  if(kind==="product"){
   const orders=await db.prepare("SELECT COUNT(*) total FROM orders WHERE cart_json LIKE ?").bind('%'+resourceId+'%').first<{total:number}>();if(orders?.total)dependencies.push(`${orders.total} orders`);
   const analytics=await db.prepare("SELECT COUNT(*) total FROM store_events WHERE product_id=?").bind(resourceId).first<{total:number}>();if(analytics?.total)dependencies.push(`${analytics.total} analytics events`);
  }
  if(body.operation==="inspect")return {id:projectId,resourceDependencies:dependencies};
  if(dependencies.length)throw new Error("Archive instead. Connected: "+dependencies.join(", "));
  if(body.confirmation!==row[config.name])throw new Error("Type the exact resource name to delete it.");
  if(kind==="product"?!row.archived:row.status!==config.archive)throw new Error("Archive this resource before deleting it.");
  // Relationships with history are never cascaded by this flow.
  // Recheck foreign keys with a guarded DELETE in the same transactional batch.
  const guards:string[]=[];
  const bindings:unknown[]=[resourceId];
  if(path)for(const [table,column]of urlReferences){guards.push(`NOT EXISTS(SELECT 1 FROM ${table} WHERE ${column} IN (?,?))`);bindings.push(path,"https://taplex.co"+path)}
  if(kind==="event"){guards.push("NOT EXISTS(SELECT 1 FROM event_nfc_taps WHERE event_id=?)");bindings.push(resourceId)}
  if(kind==="product"){guards.push("NOT EXISTS(SELECT 1 FROM orders WHERE cart_json LIKE ?)","NOT EXISTS(SELECT 1 FROM store_events WHERE product_id=?)");bindings.push('%'+resourceId+'%',resourceId)}
  for(const {name} of tables){if(!/^[a-z_]+$/.test(name)||name==="experience_connections")continue;const keys=(await db.prepare(`PRAGMA foreign_key_list(${name})`).all<Row>()).results||[];for(const fk of keys.filter(f=>f.table===config.table&&/^[a-z_]+$/.test(String(f.from)))){guards.push(`NOT EXISTS(SELECT 1 FROM ${name} WHERE ${fk.from}=?)`);bindings.push(resourceId)}}
  guards.push(`NOT EXISTS(SELECT 1 FROM experience_connections WHERE ${config.column}=? AND experience_id<>?)`);bindings.push(resourceId,projectId);
  const result=await db.prepare(`DELETE FROM ${config.table} WHERE id=? AND ${guards.join(" AND ")}`).bind(...bindings).run();
  if(!result.meta.changes)throw new Error("Dependencies changed. Refresh before deleting.");
  return {id:projectId};
 }
 throw new Error("Choose a supported resource action.");
}
