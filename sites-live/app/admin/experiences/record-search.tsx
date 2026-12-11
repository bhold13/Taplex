"use client";
import { useState } from "react";
type Row=Record<string,any>;
export default function AdminRecordSearch({data,openExperience,openMembership}:{data:Row;openExperience:(id:string)=>void;openMembership:(id:string)=>void}){
 const [query,setQuery]=useState("");
 const records=[
  ...data.experiences.map((r:Row)=>({key:"x"+r.id,label:r.title,detail:r.subtitle,type:r.experience_type,action:()=>openExperience(r.id)})),
  ...data.programs.map((r:Row)=>({key:"m"+r.id,label:r.name,detail:r.brand_name,type:"Membership",action:()=>openMembership(r.id)})),
  ...data.events.map((r:Row)=>({key:"e"+r.id,label:r.event_name,detail:r.event_code+" "+r.client_name,type:"Event",href:"/admin/event-nfc?event="+encodeURIComponent(r.event_code)})),
  ...data.tags.map((r:Row)=>({key:"t"+r.id,label:r.tag_id,detail:r.event_code+" "+(r.destination_url||""),type:"Tag / Resolver",href:"/admin/event-nfc?event="+encodeURIComponent(r.event_code)})),
  ...data.stores.map((r:Row)=>({key:"s"+r.id,label:r.display_name,detail:r.handle,type:"Store",href:"/p/"+encodeURIComponent(r.handle)})),
  ...data.products.map((r:Row)=>({key:"p"+r.id,label:r.name,detail:data.stores.find((s:Row)=>s.id===r.profile_id)?.display_name||"TapLex",type:"Product",href:"/admin?tab=products"})),
  ...(data.batches||[]).map((r:Row)=>({key:"b"+r.id,label:r.batch_number,detail:r.product_type,type:"Inventory batch",href:"/admin?tab=nfc"})),
  ...data.units.map((r:Row)=>({key:"u"+r.id,label:r.serial_number,detail:r.resolver_token||r.status,type:"Inventory / Resolver",href:"/admin?tab=nfc"})),
 ] as {key:string;label:string;detail:string;type:string;href?:string;action?:()=>void}[];
 const matches=query.trim()?records.filter(r=>(r.label+" "+r.detail+" "+r.type).toLowerCase().includes(query.trim().toLowerCase())).slice(0,40):[];
 return <section className="xw-panel"><h2>Find & manage</h2><label>Search all TapLex records<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Malibu, DEMO26, membership, tag or batch"/></label><nav className="xw-actions" aria-label="Manage TapLex"><a href="/admin/experiences">Experiences & music</a><a href="/admin/memberships">Memberships</a><a href="/admin/event-nfc">Events & resolver links</a><a href="/admin?tab=nfc">NFC tags & inventory</a><a href="/admin?tab=products">Stores & products</a></nav>{query.trim()?<div aria-live="polite"><p>{matches.length?`${matches.length} matching records`:"No matching records."}</p>{matches.map(r=><article className="xw-connection" key={r.key}><div><small>{r.type}</small><p><b>{r.label}</b><br/>{r.detail}</p></div>{r.action?<button onClick={r.action}>Manage</button>:<a href={r.href}>Open</a>}</article>)}</div>:null}</section>
}
