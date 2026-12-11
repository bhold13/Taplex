/* eslint-disable @next/next/no-html-link-for-pages, @next/next/no-img-element */

import ExperiencePageLinks from "./experience-page-links";
import type { ReactNode } from "react";
import { orderedExperienceBlocks } from "@/lib/experience-layout";
import { safeExperienceLink } from "@/lib/experience-links";
type ExperienceSection = {
  id: string;
  type: string;
  enabled?: boolean;
  title: string;
  body: string;
  url: string;
};

type ExperienceContent = Record<string, any> & { sections?: ExperienceSection[] };
type Experience = {
  title: string;
  subtitle: string;
  experienceType: string;
  heroImage: string | null;
  logo: string | null;
  description: string;
  content: ExperienceContent;
};

function externalUrl(value:string){try{return safeExperienceLink(value)}catch{return ""}}

function ExperienceSectionCard({ section }: { section: ExperienceSection }) {
  const url = externalUrl(section.url);
  if (["track","player"].includes(section.type) && /\.(mp3|m4a|ogg|wav)(\?|$)/i.test(url)) return <article className="experience-section"><h2>{section.title}</h2><audio controls preload="none" src={url}/><p>{section.body}</p></article>;
  if (section.type==="video" && /\.(mp4|webm)(\?|$)/i.test(url)) return <article className="experience-section"><h2>{section.title}</h2><video controls preload="metadata" src={url} style={{maxWidth:"100%"}}/><p>{section.body}</p></article>;
  if (["hero","gallery","performer","speaker","vendor","sponsor"].includes(section.type) && url) {
    return <figure className="experience-section experience-gallery"><img src={url} alt={section.title || "Experience gallery"}/><figcaption>{section.title}{section.body?<p>{section.body}</p>:null}</figcaption></figure>;
  }
  if (section.type === "cta" && url) {
    return <a className="experience-cta" href={url} target="_blank" rel="noreferrer">{section.title || "Continue"}</a>;
  }
  return <article className={`experience-section experience-${section.type}`}><span>{section.type}</span>{section.title ? <h2>{section.title}</h2> : null}{section.body ? <p>{section.body}</p> : null}{url ? <a href={url} target="_blank" rel="noreferrer">Open {section.type}</a> : null}</article>;
}

export default function GeneralExperience({ experience, signup, connections }: { experience: Experience; signup?:ReactNode; connections?:ReactNode }) {
  const c=experience.content;
  const sections=Array.isArray(c.sections)?c.sections.filter(s=>s.enabled!==false):[];
  const sectionUrls=new Set(sections.map(s=>externalUrl(s.url)).filter(Boolean));
  const header=<header className={`experience-client-header align-${c.logoAlignment==="left"?"left":"center"}${experience.heroImage?" has-cover":""}`} style={experience.heroImage?{backgroundImage:`linear-gradient(180deg,rgba(7,7,7,.25),#070707),url(${experience.heroImage})`}:{}}>
    {experience.logo?<div className={`experience-client-logo logo-${["small","large"].includes(c.logoSize)?c.logoSize:"medium"}`}><img src={experience.logo} alt={`${experience.title} logo`}/></div>:null}
    <h1>{experience.title}</h1>{experience.subtitle?<p>{experience.subtitle}</p>:null}
  </header>;
  const details=<>{experience.description?<p className="experience-lead">{experience.description}</p>:null}{c.story?<article><h2>The Story</h2><p>{c.story}</p></article>:null}
    {experience.experienceType==="event"?<article><h2>Event details</h2><p>{[c.date,c.startTime&&`${c.startTime}–${c.endTime}`,c.venue,c.address].filter(Boolean).join(" · ")}</p></article>:null}
    {experience.experienceType==="equipment"?<article><h2>{c.assetType||"Bookable asset"}</h2><p>{c.hourlyRate?`$${c.hourlyRate}/hour`:"Pricing available"}{c.availability?` · ${c.availability}`:""}</p>{c.rules?<p>{c.rules}</p>:null}</article>:null}</>;
  const contacts=<div className="experience-contact">{c.contactEmail&&c.showContactEmail!==false?<a href={`mailto:${c.contactEmail}`}>{c.contactEmail}</a>:null}{c.contactPhone&&c.showContactPhone!==false?<a href={`tel:${c.contactPhone}`}>{c.contactPhone}</a>:null}{externalUrl(c.instagram)&&!sectionUrls.has(externalUrl(c.instagram))?<a href={externalUrl(c.instagram)}>Instagram</a>:null}{externalUrl(c.website)&&!sectionUrls.has(externalUrl(c.website))&&externalUrl(c.website)!==externalUrl(c.primaryCtaUrl)?<a href={externalUrl(c.website)}>Website</a>:null}</div>;
  const blocks:Record<string,ReactNode>={header,signup,details,contacts,connections,links:<ExperiencePageLinks links={c.pageLinks}/>,cta:externalUrl(c.primaryCtaUrl)&&!sectionUrls.has(externalUrl(c.primaryCtaUrl))?<a className="experience-cta" href={externalUrl(c.primaryCtaUrl)} target="_blank" rel="noreferrer">{c.primaryCtaLabel||"Continue"}</a>:null};
  for(const section of sections)blocks["section:"+section.id]=<ExperienceSectionCard section={section}/>;
  return <main className="public-experience experience-client-page">{orderedExperienceBlocks(c,experience.experienceType).map(block=>blocks[block.id]?<div className={`experience-layout-block block-${block.id.split(":")[0]}`} key={block.id}>{blocks[block.id]}</div>:null)}</main>;
}
