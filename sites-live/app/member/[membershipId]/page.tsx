import { requireTapLexUser } from "@/app/user-auth";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { isConfiguredAdmin } from "@/lib/admin";
import { notFound } from "next/navigation";
export const dynamic="force-dynamic";
export default async function MemberWallet({params}:{params:Promise<{membershipId:string}>}){
 const {membershipId}=await params;return <Wallet id={membershipId}/>;
}
async function Wallet({id}:{id:string}){
 const user=await requireTapLexUser("/member/"+encodeURIComponent(id));await ensureDatabaseSchema();const db=requireDatabase();
 const m=await db.prepare("SELECT m.*,p.name program_name,p.status program_status,t.name tier_name,t.perks_json FROM memberships m JOIN membership_programs p ON p.id=m.program_id JOIN membership_tiers t ON t.id=m.tier_id WHERE m.id=?").bind(id).first<Record<string,any>>();
 if(!m){const sale=await db.prepare("SELECT email FROM membership_sales WHERE id=?").bind(id).first<{email:string}>();if(!sale||(sale.email!==user.email.toLowerCase()&&!isConfiguredAdmin(user.email)))notFound();return <main className="membership-admin"><h1>Confirming your membership</h1><p>Your membership appears once Stripe confirms payment. No access is granted from this return link alone.</p><a href={"/member/"+id}>Refresh confirmation</a></main>;}
 if(m.email.toLowerCase()!==user.email.toLowerCase()&&!isConfiguredAdmin(user.email))notFound();
 const active=m.status==="active"&&m.program_status==="active"&&(!m.expires_at||Date.parse(m.expires_at)>Date.now());
 const [events,content]=active?await Promise.all([
 db.prepare("SELECT e.event_name,e.event_code,a.entry_type FROM membership_event_access a JOIN event_nfc_events e ON e.id=a.event_id WHERE a.program_id=? AND (a.tier_id=? OR a.tier_id IS NULL) AND e.status='active'").bind(m.program_id,m.tier_id).all<Record<string,any>>(),
 db.prepare("SELECT e.title,e.slug FROM membership_content_links l JOIN experiences e ON e.id=l.experience_id WHERE l.program_id=? AND (l.tier_id=? OR l.tier_id IS NULL) AND e.status='published'").bind(m.program_id,m.tier_id).all<Record<string,any>>()
 ]):[{results:[]},{results:[]}];
 return <main className="member-wallet"><section className="wallet-card"><p>TapLex digital membership</p><h1>{m.program_name}</h1><b>{m.tier_name} MEMBER</b><span>{m.member_name}</span><small>{active?"Active":"Not active"}</small></section><section><h2>Your membership</h2><p>{active?"Welcome back. Your included experiences are below.":"Your membership is not currently active. Please contact the organizer."}</p>{m.expires_at?<p>Valid through {new Date(m.expires_at).toLocaleDateString()}</p>:null}<h3>Benefits</h3><ul>{(JSON.parse(m.perks_json||"[]") as string[]).map((p,i)=><li key={i}>{p}</li>)}</ul>{active?<><h3>Events</h3>{events.results.map(e=><p key={e.event_code}><a href={"/events/"+e.event_code}>{e.event_name}</a> · {e.entry_type}</p>)}<h3>Albums & experiences</h3>{content.results.map(c=><p key={c.slug}><a href={"/x/"+c.slug}>{c.title}</a></p>)}</>:null}</section></main>;
}
