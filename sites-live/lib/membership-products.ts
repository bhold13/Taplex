import { requireDatabase } from "@/lib/runtime";
/** Idempotently materialize tier checkout offers in the existing catalog. */
export async function syncMembershipProducts(programId: string) {
 const db=requireDatabase();
 const rows=await db.prepare(`SELECT t.*,p.name program_name,p.description program_description,p.seller_profile_id,p.status program_status
 FROM membership_tiers t JOIN membership_programs p ON p.id=t.program_id WHERE p.id=?`).bind(programId).all<Record<string,any>>();
 const statements=[];
 for(const t of rows.results||[]){
  const productId=t.product_id||t.id;
  statements.push(db.prepare(`INSERT INTO products(id,profile_id,store_scope,name,slug,description,price_cents,product_type,category,requires_shipping,active)
  VALUES(?,?,'client',?,?,?,?, 'membership','Memberships',?,?) ON CONFLICT(id) DO UPDATE SET profile_id=excluded.profile_id,name=excluded.name,
  description=excluded.description,price_cents=excluded.price_cents,requires_shipping=excluded.requires_shipping,active=excluded.active,updated_at=CURRENT_TIMESTAMP`)
  .bind(productId,t.seller_profile_id,t.program_name+" · "+t.name,"membership-"+t.id,t.description||t.program_description,t.price_cents,t.physical_product==="digital"?0:1,t.program_status==="active"&&t.status==="available"&&t.seller_profile_id?1:0));
  statements.push(db.prepare("UPDATE membership_tiers SET product_id=? WHERE id=? AND product_id IS NULL").bind(productId,t.id));
 }
 if(statements.length)await db.batch(statements);
}
