import { signupResponseText } from "@/lib/experience-signup-fields";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
export async function sendExperienceSignupNotification(id:string) {
  const db=requireDatabase();
  const row=await db.prepare("SELECT c.*,e.title FROM experience_contacts c JOIN experiences e ON e.id=c.experience_id WHERE c.id=?").bind(id).first<{id:string;title:string;name:string;email:string;phone:string;message:string;created_at:string;notification_email:string;notification_status:string;responses_json:string;experience_id:string}>();
  if(!row || !row.notification_email || row.notification_status==="sent" || row.notification_status==="off")return;
  if(!runtimeEnv.RESEND_API_KEY){await db.prepare("UPDATE experience_contacts SET notification_status='not_configured' WHERE id=?").bind(id).run();return;}
  let sent=false;
  for(let attempt=0;attempt<2;attempt++){
    try {
      const r=await fetch("https://api.resend.com/emails",{method:"POST",signal:AbortSignal.timeout(8000),headers:{Authorization:`Bearer ${runtimeEnv.RESEND_API_KEY}`,"Content-Type":"application/json","Idempotency-Key":`experience-signup-${id}`},body:JSON.stringify({from:runtimeEnv.PASSWORD_RESET_FROM_EMAIL||"TapLex <accounts@taplex.co>",to:[row.notification_email],subject:`New signup: ${row.title}`,text:`New signup for ${row.title}\n\nName: ${row.name}\nEmail: ${row.email||"Not provided"}\nPhone: ${row.phone||"Not provided"}\nMessage: ${row.message||"None"}\n\n${signupResponseText(row.responses_json)}\n\nSubmitted: ${row.created_at}\n\nThe visitor agreed to share these details for this signup or inquiry.\nThis signup is also saved in your TapLex experience Contacts inbox.\nManage your experience: https://taplex.co/client/experiences?experience=${row.experience_id}`,...(row.email?{reply_to:row.email}:{})})});
      if(r.ok){sent=true;break;}
      if(r.status<500 && r.status!==429)break;
    }catch{/* Retry once; never discard the saved contact on delivery failure. */}
  }
  await db.prepare("UPDATE experience_contacts SET notification_status=?,notification_sent_at=CASE WHEN ?='sent' THEN CURRENT_TIMESTAMP ELSE notification_sent_at END WHERE id=?").bind(sent?"sent":"failed",sent?"sent":"failed",id).run();
}
