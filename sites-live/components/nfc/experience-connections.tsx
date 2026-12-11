import { requireDatabase } from "@/lib/runtime";
export default async function ExperienceConnections({experienceId}:{experienceId:string}){
 const db=requireDatabase();
 const result=await db.prepare(`SELECT c.*,e.event_name,e.event_code,e.status event_status,p.name program_name,p.slug program_slug,p.status program_status,p.visibility program_visibility,
 pr.name product_name,pr.active product_active,pr.archived product_archived,pr.price_cents,ps.handle product_handle,ps.published product_published,
 s.handle store_handle,s.display_name store_name,s.published store_published,a.name asset_name,a.slug asset_slug,a.status asset_status,
 x.title linked_title,x.slug linked_slug,x.status linked_status,x.visibility linked_visibility
 FROM experience_connections c LEFT JOIN event_nfc_events e ON e.id=c.event_id LEFT JOIN membership_programs p ON p.id=c.program_id
 LEFT JOIN products pr ON pr.id=c.product_id LEFT JOIN profiles ps ON ps.id=pr.profile_id LEFT JOIN profiles s ON s.id=c.profile_id
 LEFT JOIN bookable_assets a ON a.id=c.asset_id LEFT JOIN experiences x ON x.id=c.linked_experience_id WHERE c.experience_id=?`).bind(experienceId).all<Record<string,any>>();
 const rows=(result.results||[]).flatMap(r=>{
 if(r.event_id&&r.event_status==="active")return [{id:r.id,title:r.event_name,url:"/events/"+r.event_code,label:"Event details"}];
 if(r.program_id&&r.program_status==="active"&&r.program_visibility==="public")return [{id:r.id,title:r.program_name,url:"/m/"+r.program_slug,label:"Choose membership package"}];
 if(r.product_id&&r.product_active&&!r.product_archived&&r.product_published)return [{id:r.id,title:r.product_name,url:"/p/"+r.product_handle+"#store",label:"Shop · $"+(r.price_cents/100).toFixed(2)}];
 if(r.profile_id&&r.store_published)return [{id:r.id,title:r.store_name,url:"/p/"+r.store_handle+"#store",label:"Store, contact & booking"}];
 if(r.asset_id&&r.asset_status==="available")return [{id:r.id,title:r.asset_name,url:"/book/"+r.asset_slug,label:"View availability & book"}];
 if(r.linked_experience_id&&r.linked_status==="published")return [{id:r.id,title:r.linked_title,url:"/x/"+r.linked_slug,label:r.linked_visibility==="private"?"Member content":"Open experience"}];return [];
 });
 if(!rows.length)return null;
 return <section className="public-experience"><div className="experience-body"><h2>Explore this experience</h2>{rows.map(r=><article className="experience-section" key={r.id}><h3>{r.title}</h3><a className="experience-cta" href={r.url}>{r.label}</a></article>)}</div></section>;
}
