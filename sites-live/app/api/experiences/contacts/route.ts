import { applyThreadHausSignupPreset } from "@/lib/threadhaus-signup-preset";
import { signupResponses } from "@/lib/experience-signup-fields";
import { authorizeProfileApi } from "@/lib/profile-auth";
import { isConfiguredAdmin } from "@/lib/admin";
import { ensureDatabaseSchema } from "@/lib/database";
import { sendExperienceSignupNotification } from "@/lib/experience-notifications";
import { requireDatabase, runtimeEnv, runInBackground } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";
import { enforceRateLimit, requestFingerprint } from "@/lib/taplex-auth";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  await ensureDatabaseSchema();
  const db = requireDatabase();
  const id = new URL(request.url).searchParams.get("id") || "";
  const experience = await db.prepare("SELECT u.email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(id).first<{email:string}>();
  if (!experience || (!isConfiguredAdmin(auth.user.email) && normalizeEmail(experience.email) !== normalizeEmail(auth.user.email))) return Response.json({error:"Experience not found."}, {status:404, headers});
  const rows = await db.prepare("SELECT id,name,email,phone,message,consent_text,created_at,notification_email,notification_status,notification_sent_at,responses_json FROM experience_contacts WHERE experience_id=? ORDER BY created_at DESC,id DESC LIMIT 1000").bind(id).all();
  return Response.json({contacts:rows.results || [],emailConfigured:Boolean(runtimeEnv.RESEND_API_KEY)}, {headers});
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site") return Response.json({error:"Cross-site request rejected."}, {status:403, headers});
  if (Number(request.headers.get("content-length") || 0) > 32768) return Response.json({error:"The form is too large."}, {status:413, headers});
  try {
    const body=await request.text();
    if(new TextEncoder().encode(body).byteLength>32768)return Response.json({error:"The form is too large."},{status:413,headers});
    const raw = JSON.parse(body) as Record<string, unknown>;
    if(raw.action==="resend") {
      const auth=await authorizeProfileApi(request);if(!auth.ok)return auth.response;
      await ensureDatabaseSchema();const db=requireDatabase();
      const row=await db.prepare("SELECT c.id,u.email FROM experience_contacts c JOIN experiences e ON e.id=c.experience_id JOIN taplex_users u ON u.id=e.owner_user_id WHERE c.id=?").bind(String(raw.id||"")).first<{id:string;email:string}>();
      if(!row||(!isConfiguredAdmin(auth.user.email)&&normalizeEmail(row.email)!==normalizeEmail(auth.user.email)))return Response.json({error:"Signup not found."},{status:404,headers});
      await enforceRateLimit(`experience-resend:${auth.user.email}`,20);
      await sendExperienceSignupNotification(row.id);
      return Response.json({ok:true},{headers});
    }
    if (raw.company) return Response.json({ok:true}, {headers});
    await ensureDatabaseSchema();
    await enforceRateLimit(`experience-contact:${await requestFingerprint(request)}`, 20);
    const db = requireDatabase();
    let experience = await db.prepare("SELECT e.*,u.email owner_email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.slug=? AND e.status='published' AND e.visibility='public' LIMIT 1").bind(String(raw.slug || "")).first<{id:string;title:string;content_json:string;owner_email:string}>();
    if (!experience) return Response.json({error:"This signup form is unavailable."}, {status:404, headers});
    experience=await applyThreadHausSignupPreset(experience) as typeof experience;
    const c = JSON.parse(experience.content_json || "{}");
    if (!c.contactCapture) return Response.json({error:"This signup form is unavailable."}, {status:404, headers});
    const name = cleanSingleLine(raw.name, 120);
    const email = c.captureEmail === false ? "" : normalizeEmail(cleanSingleLine(raw.email, 254));
    const phone = c.capturePhone === false ? "" : cleanSingleLine(raw.phone, 60);
    const message = c.captureMessage===false?"":cleanSingleLine(raw.message, 2000);
    if (c.captureNameRequired!==false && !name) throw new Error("Add your name.");
    if(c.captureEmailRequired===true && !email)throw new Error("Add your email address.");
    if(c.capturePhoneRequired===true && !phone)throw new Error("Add your phone number.");
    if (c.captureContactRequired!==false && !email && !phone) throw new Error("Add an email address or phone number.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Add a valid email address.");
    if (phone && (!/^\+?[0-9 () .-]{7,60}$/.test(phone) || phone.replace(/\D/g, "").length < 7)) throw new Error("Add a valid phone number.");
    if (raw.consent !== true) throw new Error("Please agree to share your details with this client.");
    const responses=signupResponses(c,raw);
    const consent = `I agree to share these details with ${experience.title} so they can contact me about this signup or inquiry.`;
    const id=crypto.randomUUID();
    const recipient=normalizeEmail(String(c.signupNotificationEmail || experience.owner_email));
    const notifications=c.signupNotifications!==false && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient);
    await db.prepare("INSERT INTO experience_contacts(id,experience_id,name,email,phone,message,consent_text,notification_email,notification_status,responses_json) VALUES(?,?,?,?,?,?,?,?,?,?)").bind(id,experience.id,name,email,phone,message,consent,notifications?recipient:"",notifications?"pending":"off",JSON.stringify(responses)).run();
    if(notifications)runInBackground(sendExperienceSignupNotification(id));
    return Response.json({ok:true}, {status:201, headers});
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not submit your details.";
    const expected = /^(Add |Please |Too many attempts)/.test(message);
    return Response.json({error:expected ? message : "Could not submit your details. Please try again."}, {status:expected ? 400 : 503, headers});
  }
}
