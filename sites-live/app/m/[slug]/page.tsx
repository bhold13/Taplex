import { notFound } from "next/navigation";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { isConfiguredAdmin } from "@/lib/admin";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import MembershipBuy from "@/components/customer/membership-buy";
export const dynamic="force-dynamic";
export default async function MembershipStore({params,searchParams}:{params:Promise<{slug:string}>;searchParams:Promise<{preview?:string}>}){
 const {slug}=await params;const query=await searchParams;const user=query.preview==="1"?await getChatGPTUser():null;const preview=Boolean(user&&isConfiguredAdmin(user.email));
 await ensureDatabaseSchema();const db=requireDatabase();
 const p=await db.prepare("SELECT p.*,s.handle seller_handle FROM membership_programs p LEFT JOIN profiles s ON s.id=p.seller_profile_id WHERE p.slug=?").bind(slug).first<Record<string,any>>();
 if(!p||(!preview&&(p.status!=="active"||p.visibility!=="public")))notFound();
 const [tiers,events,content]=await Promise.all([
 db.prepare("SELECT * FROM membership_tiers WHERE program_id=? AND status='available' ORDER BY sort_order").bind(p.id).all<Record<string,any>>(),
 db.prepare("SELECT a.tier_id,a.entry_type,e.event_name,e.event_code FROM membership_event_access a JOIN event_nfc_events e ON e.id=a.event_id WHERE a.program_id=? AND e.status='active'").bind(p.id).all<Record<string,any>>(),
 db.prepare("SELECT l.tier_id,e.title,e.slug FROM membership_content_links l JOIN experiences e ON e.id=l.experience_id WHERE l.program_id=? AND e.status='published'").bind(p.id).all<Record<string,any>>()]);
 return <main className="membership-public"><section className="membership-hero">{preview?<p role="status">OWNER PREVIEW · Checkout disabled</p>:null}<h1>{p.name}</h1><p>{p.description}</p>{p.seller_handle?<a href={"/p/"+p.seller_handle+"#store"}>More from this seller</a>:null}</section><section className="membership-tier-grid">{(tiers.results||[]).map(t=><article key={t.id}><h2>{t.name}</h2><b>${(t.price_cents/100).toFixed(2)} <small>{t.billing_type==="one_time"?"once":t.billing_type}</small></b><p>{t.physical_product==="digital"?"Digital membership":t.physical_product+" included; US shipping included"}</p><ul>{(JSON.parse(t.perks_json||"[]") as string[]).map((perk,i)=><li key={i}>{perk}</li>)}</ul><h3>Included experiences</h3><ul>{(events.results||[]).filter(e=>!e.tier_id||e.tier_id===t.id).map(e=><li key={e.event_code}><a href={"/events/"+e.event_code}>{e.event_name}</a> · {e.entry_type}</li>)}{(content.results||[]).filter(c=>!c.tier_id||c.tier_id===t.id).map(c=><li key={c.slug}><a href={"/x/"+c.slug}>{c.title}</a></li>)}</ul><MembershipBuy tierId={t.id} slug={slug} disabled={preview}/></article>)}</section><section className="membership-hero"><h2>Membership terms</h2><p style={{whiteSpace:"pre-wrap"}}>{p.terms||"Benefits are those listed in your selected package. Physical products include US shipping. Recurring packages renew at the displayed billing interval."}</p></section></main>;
}
