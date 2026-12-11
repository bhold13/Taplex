/* eslint-disable @next/next/no-img-element */
import { validBandcampEmbed } from "@/lib/bandcamp";
import { safeExperienceLink } from "@/lib/experience-links";
type Row=Record<string,any>;
function link(v:unknown){try{return safeExperienceLink(v)}catch{return ""}}
export default function MusicBookletExperience({experience}:{experience:Row}){
 const c=experience.content||{},tracks=(c.tracks||[]).filter((x:Row)=>x.enabled!==false),bts=(c.btsEntries||[]).filter((x:Row)=>x.enabled!==false),media=(c.mediaLinks||[]).filter((x:Row)=>x.enabled!==false),embed=validBandcampEmbed(c.bandcampEmbedUrl),album=link(c.bandcampUrl||c.primaryCtaUrl);
 return <main className="music-booklet">
  <header className="music-booklet-hero" style={c.bannerImage?{backgroundImage:`linear-gradient(180deg,rgba(0,0,0,.15),#070707),url(${c.bannerImage})`}:{}}><a href="/" className="experience-brand"><img src="/taplex-logo.webp" alt="TapLex"/></a><div>{experience.heroImage?<img className="album-cover" src={experience.heroImage} alt={`${c.releaseName||experience.title} cover art`}/>:null}<section><small>{String(c.releaseType||"release").toUpperCase()}</small><h1>{c.releaseName||experience.title}</h1><h2>{c.artistName||experience.subtitle}</h2>{c.releaseDate?<p>{c.releaseDate}</p>:null}</section></div></header>
  <section className="music-booklet-body">
   {embed&&c.bandcampVisible!==false?<section className="bandcamp-player"><h2>Listen</h2><iframe title={`Bandcamp player for ${c.releaseName||experience.title}`} src={embed} seamless loading="lazy" allow="encrypted-media"/></section>:null}
   {album?<a className="experience-cta" href={album} target="_blank" rel="noreferrer">Open on Bandcamp</a>:null}
   {c.releaseIntroduction?<p className="experience-lead">{c.releaseIntroduction}</p>:null}
   {(c.releaseStory||experience.description)?<article><span>THE STORY</span><h2>Behind the release</h2><p>{c.releaseStory||experience.description}</p></article>:null}
   {tracks.length?<section><span>TRACKS &amp; STORIES</span><h2>Explore the songs</h2><div className="track-stories">{tracks.map((t:Row,i:number)=><details key={t.id||i}><summary><b>{String(i+1).padStart(2,"0")}</b><span>{t.title||`Track ${i+1}`}<small>{t.featuredArtists?`Featuring ${t.featuredArtists}`:"Tap to open the story"}</small></span></summary><div>{t.artwork?<img src={t.artwork} alt=""/>:null}{t.story?<p>{t.story}</p>:null}{t.lyrics?<details><summary>Lyrics</summary><p>{t.lyrics}</p></details>:null}{t.credits?<p><b>Credits:</b> {t.credits}</p>:null}<div className="experience-contact">{link(t.listeningUrl||album)?<a href={link(t.listeningUrl||album)} target="_blank" rel="noreferrer">{t.listeningUrl?"Listen to this song":"Open Full Album"}</a>:null}{link(t.musicVideoUrl)?<a href={link(t.musicVideoUrl)} target="_blank" rel="noreferrer">Music video</a>:null}{link(t.btsVideoUrl)?<a href={link(t.btsVideoUrl)} target="_blank" rel="noreferrer">Behind the scenes</a>:null}</div></div></details>)}</div></section>:null}
   {bts.length?<section><span>BEHIND THE SCENES</span><h2>How it came together</h2><div className="bts-grid">{bts.map((x:Row,i:number)=><article key={x.id||i}>{x.image?<img src={x.image} alt={x.caption||x.title||"Behind the scenes"}/>:null}<h3>{x.title}</h3>{x.date?<small>{x.date}</small>:null}<p>{x.story||x.caption}</p>{link(x.videoUrl)?<a href={link(x.videoUrl)} target="_blank" rel="noreferrer">Watch BTS</a>:null}</article>)}</div></section>:null}
   {media.length?<section><span>WATCH &amp; EXPLORE</span><h2>Videos and bonus content</h2><div className="media-link-grid">{media.map((x:Row,i:number)=><a key={x.id||i} href={link(x.url)} target="_blank" rel="noreferrer">{x.thumbnail?<img src={x.thumbnail} alt=""/>:null}<small>{String(x.category).replaceAll("_"," ")}</small><b>{x.title||"Open content"}</b></a>)}</div></section>:null}
   {c.credits?<article><span>CREDITS</span><p>{c.credits}</p></article>:null}
  </section>
 </main>
}
