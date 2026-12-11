import { safeExperienceLink } from "@/lib/experience-links";
export default function ExperiencePageLinks({links}:{links?:unknown}){
 const buttons=(Array.isArray(links)?links:[]).flatMap((l:{id?:string;label?:string;url?:string;enabled?:boolean})=>{if(l.enabled===false||!l.label)return [];try{const url=safeExperienceLink(l.url);return url?[{...l,url}]:[];}catch{return [];}});
 return buttons.length?<section className="experience-page-links" aria-label="More links">{buttons.map((l,i)=><a key={l.id||i} className="experience-cta" href={l.url} target="_blank" rel="noreferrer">{l.label}</a>)}</section>:null;
}
