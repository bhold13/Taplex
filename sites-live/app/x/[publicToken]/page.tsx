import { getTapLexUser } from "@/app/user-auth";
import ExperienceConnections from "@/components/nfc/experience-connections";
import { notFound, redirect } from "next/navigation";
import MusicExperience from "@/components/nfc/music-experience";
import { NFC_TOKEN_PATTERN } from "@/lib/nfc-core";
import { getPublicNfcExperience } from "@/lib/nfc-experiences";
import { getPublicExperience } from "@/lib/experiences";
import ExperiencePageLinks from "@/components/nfc/experience-page-links";
import ExperienceContactForm from "@/components/nfc/experience-contact-form";
import { orderedExperienceBlocks } from "@/lib/experience-layout";
import GeneralExperience from "@/components/nfc/general-experience";
import MusicBookletExperience from "@/components/nfc/music-booklet-experience";
import ProductStoryExperience from "@/components/nfc/product-story-experience";
import { resolveMembershipTag, validHttps } from "@/lib/memberships";
import { requireDatabase } from "@/lib/runtime";
import { ensureDatabaseSchema } from "@/lib/database";
import { secureDestination } from "@/lib/membership-setup";
import { scheduledProjectDestination } from "@/lib/project-schedules";

export const dynamic = "force-dynamic";

export default async function PublicNfcExperience({ params, searchParams }: {
  params: Promise<{ publicToken: string }>;
  searchParams: Promise<{ tap?: string; preview?: string }>;
}) {
  const { publicToken } = await params;
  if(/^tls_[a-f0-9]{32}$/.test(publicToken)){
    await ensureDatabaseSchema();
    const tap=await requireDatabase().prepare("SELECT t.destination,e.slug,e.status FROM setup_taps t LEFT JOIN experiences e ON e.id=t.experience_id WHERE t.token=?").bind(publicToken).first<{destination:string|null;slug:string|null;status:string|null}>();
    if(!tap)notFound();
    if(tap.destination){let target="";try{target=secureDestination(tap.destination)}catch{notFound()}redirect(target);}
    if(!tap.slug||tap.status!=="published")notFound();redirect("/x/"+tap.slug);
  }
  if(/^tlm_[a-f0-9]{32}$/.test(publicToken)){
    await ensureDatabaseSchema();const db=requireDatabase();
    const tag=await db.prepare("SELECT t.destination,p.slug FROM membership_program_tags t JOIN membership_programs p ON p.id=t.program_id WHERE t.token=? AND t.active=1 AND p.status='active' AND p.visibility='public'").bind(publicToken).first<{destination:string;slug:string}>();
    if(!tag)notFound();
    if(tag.destination==="home")redirect("/m/"+tag.slug);
    if(tag.destination.startsWith("/events/")){
      if(!await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=? AND status='active'").bind(tag.destination.slice(8)).first())notFound();
      redirect(tag.destination);
    }
    if(tag.destination.startsWith("/x/")){
      if(!await db.prepare("SELECT id FROM experiences WHERE slug=? AND status='published'").bind(tag.destination.slice(3)).first())notFound();
      redirect(tag.destination);
    }
    let destination="";try{destination=secureDestination(tag.destination)}catch{notFound()}redirect(destination);
  }
  if (!NFC_TOKEN_PATTERN.test(publicToken)) {
    const viewer=await getTapLexUser();
    const preview=(await searchParams).preview==="1";
    const general = await getPublicExperience(publicToken,preview,viewer?.email||"");
    if (!general) {
      const memberTag = await resolveMembershipTag(publicToken);
      if (!memberTag || memberTag.tag_status !== "assigned" || memberTag.membership_status !== "active" || (memberTag.expires_at && Date.parse(String(memberTag.expires_at)) < Date.now())) notFound();
      try { await requireDatabase().prepare("UPDATE membership_tags SET last_tapped_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(memberTag.tag_record_id).run(); } catch {}
      const destination = String(memberTag.current_destination || "membership_home");
      if (validHttps(destination)) redirect(destination);
      redirect(`/member/${encodeURIComponent(String(memberTag.membership_id))}`);
    }
    const scheduled = preview ? "" : scheduledProjectDestination(general.content.projectSchedules, general.slug);
    if(scheduled && scheduled!=="page") redirect(scheduled);
    if(!preview && !scheduled && ["internal","external"].includes(general.content.destinationMode) && general.content.destinationUrl && general.content.destinationUrl!=="/x/"+general.slug)redirect(general.content.destinationUrl);
    if(!scheduled && !general.content.destinationMode && general.experienceType==="link"&&!preview&&general.content.primaryCtaUrl)redirect(general.content.primaryCtaUrl);
    const c=general.content as Record<string,any>;
    const signup=c.contactCapture?<ExperienceContactForm slug={general.slug} title={general.title} email={c.captureEmail!==false} phone={c.capturePhone!==false} nameRequired={c.captureNameRequired!==false} contactRequired={c.captureContactRequired!==false} emailRequired={c.captureEmailRequired===true} phoneRequired={c.capturePhoneRequired===true} showMessage={c.captureMessage!==false} nameLabel={c.captureNameLabel} emailLabel={c.captureEmailLabel} phoneLabel={c.capturePhoneLabel} heading={c.captureHeading} buttonLabel={c.captureButtonLabel} successMessage={c.captureSuccess} socials={c.captureSocials||[]} questions={c.signupQuestions||[]} preview={preview}/>:null;
    const connections=<ExperienceConnections experienceId={general.id}/>;
    const specialized=["music","product"].includes(general.experienceType);
    const page=specialized?orderedExperienceBlocks(c,general.experienceType).map(b=><div className="experience-layout-block" key={b.id}>{b.id==="signup"?signup:b.id==="connections"?connections:b.id==="links"?<ExperiencePageLinks links={c.pageLinks}/>:general.experienceType==="music"?<MusicBookletExperience experience={general}/>:<ProductStoryExperience experience={general}/>}</div>):<GeneralExperience experience={general} signup={signup} connections={connections}/>;
    return <div className="experience-page-shell">{page}<footer className="experience-page-footer"><a href="/">Powered by TapLex</a><span>Networking never stops.</span></footer></div>;
  }
  const experience = await getPublicNfcExperience(publicToken);
  if (!experience) notFound();
  const source = (await searchParams).tap ?? "";
  return <MusicExperience experience={experience} resolverToken={NFC_TOKEN_PATTERN.test(source) ? source : ""} />;
}
