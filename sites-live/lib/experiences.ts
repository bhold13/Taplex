import { applyThreadHausSignupPreset } from "@/lib/threadhaus-signup-preset";
import { signupQuestions, signupSocialFields } from "@/lib/experience-signup-fields";
import { safeExperienceLink, experienceLinkErrors } from "@/lib/experience-links";
import { parseProjectSchedules } from "@/lib/project-schedules";
import { isConfiguredAdmin } from "@/lib/admin";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";

export const EXPERIENCE_TYPES = ["membership", "booking", "link", "store", "general", "music", "event", "product", "artist", "business", "campaign", "equipment"] as const;
export type ExperienceType = typeof EXPERIENCE_TYPES[number];

function slugify(value: unknown) {
  return cleanSingleLine(value, 90).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `experience-${crypto.randomUUID().slice(0, 8)}`;
}

export function parseContent(value: unknown) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const notificationEmail=String(source.signupNotificationEmail||"").trim();
  if(notificationEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail))throw new Error("Add a valid signup notification email address.");
  const errors=experienceLinkErrors(source);
  if(Object.keys(errors).length)throw new Error(Object.values(errors)[0]);
  const text = (key: string, max = 500) => cleanSingleLine(source[key], max);
  const longText = (value: unknown, max = 4000) => cleanSingleLine(value, max);
  const link = (value: unknown) => safeExperienceLink(value);
  const rows = (key:string, limit:number, mapper:(row:Record<string,unknown>,index:number)=>Record<string,unknown>) =>
    Array.isArray(source[key]) ? source[key].slice(0,limit).map((item,index)=>mapper(item&&typeof item==="object"?item as Record<string,unknown>:{},index)) : [];
  const sections=Array.isArray(source.sections)?source.sections.slice(0,30).map((item,index)=>{const row=item&&typeof item==="object"?item as Record<string,unknown>:{};return{id:cleanSingleLine(row.id,80)||crypto.randomUUID(),type:["hero","about","story","track","player","gallery","video","performer","speaker","vendor","sponsor","schedule","products","membership","booking","contact","lead","links","support","cta","custom"].includes(String(row.type))?String(row.type):"custom",title:cleanSingleLine(row.title,140),body:cleanSingleLine(row.body,4000),url:safeExperienceLink(row.url),sortOrder:index,enabled:row.enabled!==false}}):[];
  return {
    projectSchedules: parseProjectSchedules(source.projectSchedules),
    layoutOrder:Array.isArray(source.layoutOrder)?[...new Set(source.layoutOrder.filter((x:unknown)=>typeof x==="string" && /^(header|signup|details|cta|contacts|links|connections|content|section:[A-Za-z0-9_-]+)$/.test(x as string)))].slice(0,40):[],
    logoAlignment:source.logoAlignment==="left"?"left":"center",logoSize:["small","large"].includes(String(source.logoSize))?String(source.logoSize):"medium",
    signupPresetVersion:text("signupPresetVersion",100),captureNameRequired:source.captureNameRequired!==false,captureContactRequired:source.captureContactRequired!==false,captureNameLabel:text("captureNameLabel",180),captureEmailLabel:text("captureEmailLabel",180),capturePhoneLabel:text("capturePhoneLabel",180),captureEmailRequired:source.captureEmailRequired===true,capturePhoneRequired:source.capturePhoneRequired===true,captureMessage:source.captureMessage!==false,
    captureSocials:signupSocialFields(source.captureSocials),signupQuestions:signupQuestions(source.signupQuestions),
    signupNotifications:source.signupNotifications!==false,signupNotificationEmail:text("signupNotificationEmail",254),
    deliveryMode: ["none","qr","nfc","both"].includes(String(source.deliveryMode)) ? String(source.deliveryMode) : "none",
    destinationMode: ["page","internal","external"].includes(String(source.destinationMode))?String(source.destinationMode):"", destinationUrl: safeExperienceLink(source.destinationUrl), contactCapture: source.contactCapture===true, captureEmail: source.captureEmail!==false || source.capturePhone===false, capturePhone: source.capturePhone!==false, captureHeading:text("captureHeading",140), captureButtonLabel:text("captureButtonLabel",60), captureSuccess:text("captureSuccess",500), showContactEmail:source.showContactEmail!==false, showContactPhone:source.showContactPhone!==false, story: text("story", 4000), artistName: text("artistName"), releaseName: text("releaseName"), releaseType: text("releaseType"),
    releaseDate: text("releaseDate"), genre: text("genre"), date: text("date"), startTime: text("startTime"), endTime: text("endTime"),
    venue: text("venue"), address: text("address"), ticketUrl: text("ticketUrl", 2048), assetType: text("assetType"),
    hourlyRate: text("hourlyRate"), minimumMinutes: text("minimumMinutes"), availability: text("availability"), rules: text("rules", 2000),
    releaseIntroduction:text("releaseIntroduction",1000),releaseStory:text("releaseStory",6000),bandcampUrl:link(source.bandcampUrl),bandcampEmbedUrl:link(source.bandcampEmbedUrl),bandcampVisible:source.bandcampVisible!==false,
    credits:text("credits",3000),collection:text("collection"),brandName:text("brandName"),productIntroduction:text("productIntroduction",1000),productStory:text("productStory",6000),designProcess:text("designProcess",4000),materials:text("materials",2000),careInstructions:text("careInstructions",3000),sizing:text("sizing",1500),shopUrl:link(source.shopUrl),bannerImage:link(source.bannerImage),
    tracks:rows("tracks",100,(row,index)=>({id:cleanSingleLine(row.id,80)||crypto.randomUUID(),number:index+1,title:longText(row.title,180),featuredArtists:longText(row.featuredArtists,300),story:longText(row.story,6000),artwork:link(row.artwork),photos:Array.isArray(row.photos)?row.photos.slice(0,12).map(p=>link(p)).filter(Boolean):[],musicVideoUrl:link(row.musicVideoUrl),btsVideoUrl:link(row.btsVideoUrl),listeningUrl:link(row.listeningUrl),lyrics:longText(row.lyrics,10000),credits:longText(row.credits,3000),enabled:row.enabled!==false})),
    btsEntries:rows("btsEntries",60,row=>({id:cleanSingleLine(row.id,80)||crypto.randomUUID(),title:longText(row.title,180),story:longText(row.story,5000),date:longText(row.date,40),image:link(row.image),videoUrl:link(row.videoUrl),caption:longText(row.caption,500),enabled:row.enabled!==false})),
    mediaLinks:rows("mediaLinks",60,row=>({id:cleanSingleLine(row.id,80)||crypto.randomUUID(),category:["official_music_video","album_trailer","behind_the_scenes","live_performance","full_album","bonus_content"].includes(String(row.category))?String(row.category):"bonus_content",title:longText(row.title,180),url:link(row.url),thumbnail:link(row.thumbnail),enabled:row.enabled!==false})),
    productGallery:rows("productGallery",40,row=>({id:cleanSingleLine(row.id,80)||crypto.randomUUID(),image:link(row.image),caption:longText(row.caption,500),enabled:row.enabled!==false})),
    pageLinks:rows("pageLinks",20,row=>({id:cleanSingleLine(row.id,80)||crypto.randomUUID(),label:cleanSingleLine(row.label,80),url:link(row.url),enabled:row.enabled!==false})),
    primaryCtaLabel: text("primaryCtaLabel", 60), primaryCtaUrl: safeExperienceLink(source.primaryCtaUrl), contactEmail: text("contactEmail", 200),
    contactPhone: text("contactPhone", 80), instagram: safeExperienceLink(source.instagram), website: safeExperienceLink(source.website), sections,
  };
}

export async function listOwnerExperiences(email: string) {
  await ensureDatabaseSchema();
  const rows = await requireDatabase().prepare(`SELECT e.*,
    (SELECT COUNT(*) FROM nfc_destinations d JOIN nfc_units u ON u.destination_id=d.id WHERE d.internal_path='/x/' || e.slug) connected_tags
    FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE LOWER(u.email)=? ORDER BY e.updated_at DESC`)
    .bind(normalizeEmail(email)).all<Record<string, unknown>>();
  return (rows.results ?? []).map(experienceFromRow);
}

export async function getOwnerExperience(email: string, id: string) {
  await ensureDatabaseSchema();
  const row = await requireDatabase().prepare("SELECT e.* FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=? AND LOWER(u.email)=? LIMIT 1")
    .bind(id, normalizeEmail(email)).first<Record<string, unknown>>();
  return row ? experienceFromRow(row) : null;
}

export async function getPublicExperience(slug: string, preview = false, email = "") {
  await ensureDatabaseSchema();
  const db = requireDatabase();
  let row = await db.prepare("SELECT e.*,u.email owner_email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.slug=? LIMIT 1").bind(slug).first<Record<string,unknown>>();
  if(!row)return null;
  row=await applyThreadHausSignupPreset(row);
  const owner=email&&(normalizeEmail(email)===String(row.owner_email).toLowerCase()||isConfiguredAdmin(email));
  if(row.status!=="published"&&!(preview&&owner))return null;
  if(row.visibility==="private"&&!owner){
    if(!email)return null;
    const member=await db.prepare(`SELECT m.id FROM memberships m JOIN membership_content_links l ON l.program_id=m.program_id JOIN membership_programs p ON p.id=m.program_id JOIN membership_tiers t ON t.id=m.tier_id
      WHERE l.experience_id=? AND (l.tier_id IS NULL OR l.tier_id=m.tier_id) AND LOWER(m.email)=? AND m.status='active' AND p.status='active' AND t.status='available'
      AND datetime(m.starts_at)<=datetime('now') AND (m.expires_at IS NULL OR datetime(m.expires_at)>datetime('now')) LIMIT 1`).bind(row.id,normalizeEmail(email)).first();
    if(!member)return null;
  }
  if(!row)return null;
  const result=experienceFromRow(row);
  delete result.content.signupNotificationEmail;
  return result;
}

export async function saveExperience(email: string, raw: Record<string, unknown>) {
  await ensureDatabaseSchema();
  const db = requireDatabase();
  const owner = await db.prepare("SELECT id FROM taplex_users WHERE LOWER(email)=? LIMIT 1").bind(normalizeEmail(email)).first<{id:string}>();
  if (!owner) throw new Error("Sign in again to manage Experiences.");
  const type = EXPERIENCE_TYPES.includes(String(raw.experienceType) as ExperienceType) ? String(raw.experienceType) : "general";
  const title = cleanSingleLine(raw.title, 140);
  if (!title) throw new Error("Add an Experience title.");
  const creationKey=String(raw.creationKey||"");
  if(creationKey&&!/^[0-9a-f-]{36}$/.test(creationKey))throw new Error("Invalid draft request.");
  const id = cleanSingleLine(raw.id, 80) || creationKey || crypto.randomUUID();
  if(creationKey&&await db.prepare("SELECT id FROM experiences WHERE id=? AND owner_user_id<>?").bind(id,owner.id).first())throw new Error("Draft request belongs to another owner.");
  const current = await db.prepare("SELECT slug,status FROM experiences WHERE id=? AND owner_user_id=? LIMIT 1").bind(id, owner.id).first<{slug:string;status:string}>();
  if (raw.id && !current) throw new Error("Experience not found or not owned by this account.");
  let slug = current?.slug || slugify(raw.slug || title);
  const collision = await db.prepare("SELECT id FROM experiences WHERE slug=? AND id<>? LIMIT 1").bind(slug, id).first();
  if (collision) slug = `${slug}-${crypto.randomUUID().slice(0, 6)}`;
  const requestedStatus = String(raw.status);
  const status = ["draft", "published", "archived"].includes(requestedStatus) ? requestedStatus : current?.status || "draft";
  const now = new Date().toISOString();
  for (const date of [raw.startDate, raw.endDate]) if (date && !Number.isFinite(Date.parse(String(date)))) throw new Error("Use valid dates.");
  if (raw.startDate && raw.endDate && Date.parse(String(raw.endDate)) <= Date.parse(String(raw.startDate))) throw new Error("End must be after start.");
  await db.prepare(`INSERT INTO experiences (id,owner_user_id,slug,title,subtitle,experience_type,status,hero_image,logo,description,theme,content_json,start_date,end_date,timezone,published_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,subtitle=excluded.subtitle,
    experience_type=excluded.experience_type,status=excluded.status,hero_image=excluded.hero_image,logo=excluded.logo,
    description=excluded.description,theme=excluded.theme,content_json=excluded.content_json,start_date=excluded.start_date,
    end_date=excluded.end_date,timezone=excluded.timezone,published_at=COALESCE(experiences.published_at,excluded.published_at),updated_at=excluded.updated_at`)
    .bind(id, owner.id, slug, title, cleanSingleLine(raw.subtitle, 220), type, status, cleanSingleLine(raw.heroImage, 2048) || null,
      cleanSingleLine(raw.logo, 2048) || null, cleanSingleLine(raw.description, 4000), "obsidian", JSON.stringify(parseContent(raw.content)),
      cleanSingleLine(raw.startDate, 40) || null, cleanSingleLine(raw.endDate, 40) || null, cleanSingleLine(raw.timezone, 100) || "America/Los_Angeles",
      status === "published" ? now : null, now, now).run();
  return getOwnerExperience(email, id);
}

function experienceFromRow(row: Record<string, unknown>) {
  let content: Record<string, string> = {};
  try { content = JSON.parse(String(row.content_json || "{}")); } catch {}
  return { id: String(row.id), slug: String(row.slug), title: String(row.title), subtitle: String(row.subtitle || ""), experienceType: String(row.experience_type),
    visibility: String(row.visibility||"public"), status: String(row.status), heroImage: row.hero_image ? String(row.hero_image) : null, logo: row.logo ? String(row.logo) : null,
    description: String(row.description || ""), timezone: String(row.timezone || "America/Los_Angeles"), content,
    startDate: row.start_date ? String(row.start_date) : null, endDate: row.end_date ? String(row.end_date) : null,
    publishedAt: row.published_at ? String(row.published_at) : null, updatedAt: String(row.updated_at), connectedTags: Number(row.connected_tags || 0) };
}
