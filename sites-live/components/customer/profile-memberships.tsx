import { requireDatabase } from "@/lib/runtime";
export default async function ProfileMemberships({handle}:{handle:string}){
 let programs:Record<string,any>[]=[];
 try{programs=(await requireDatabase().prepare("SELECT p.name,p.slug,MIN(t.price_cents) price FROM membership_programs p JOIN profiles s ON s.id=p.seller_profile_id JOIN membership_tiers t ON t.program_id=p.id WHERE s.handle=? AND s.published=1 AND p.status='active' AND p.visibility='public' AND t.status='available' GROUP BY p.id").bind(handle).all<Record<string,any>>()).results||[];}
 catch(error){console.error("Membership storefront unavailable",error);return null;}
 if(!programs.length)return null;
 return <section className="profile-membership-offers" aria-label="Membership store"><h2>Membership packages</h2>{programs.map(p=><article key={p.slug}><h3>{p.name}</h3><p>From ${(p.price/100).toFixed(2)}</p><a className="button button-gold" href={"/m/"+p.slug}>Choose package & checkout</a></article>)}</section>;
}
