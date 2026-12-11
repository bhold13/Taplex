import { authorizeAdminApi } from "@/lib/admin";
import { requireDatabase } from "@/lib/runtime";
import { ensureDatabaseSchema } from "@/lib/database";
import { secureDestination } from "@/lib/membership-setup";
import { cleanSingleLine,normalizeEmail } from "@/lib/security";
export const dynamic="force-dynamic";
export async function GET(request:Request){const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;try{await ensureDatabaseSchema();return Response.json({items:(await requireDatabase().prepare("SELECT t.*,e.title,e.description,e.content_json FROM setup_taps t LEFT JOIN experiences e ON e.id=t.experience_id WHERE t.owner_email=? ORDER BY t.created_at DESC").bind(normalizeEmail(auth.user.email)).all()).results||[]},{headers:{"Cache-Control":"no-store"}})}catch{return Response.json({error:"Setup links are unavailable."},{status:503})}}
export async function POST(request:Request){
 const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;
 try{await ensureDatabaseSchema();const db=requireDatabase(),b=await request.json() as Record<string,unknown>,email=normalizeEmail(auth.user.email);
 const label=cleanSingleLine(b.label,140);if(!label)throw new Error("Add a name for this link or experience.");
 const token=b.token?String(b.token):"tls_"+crypto.randomUUID().replaceAll("-","");
 const current=b.token?await db.prepare("SELECT * FROM setup_taps WHERE token=? AND owner_email=?").bind(token,email).first<Record<string,any>>():null;
 if(b.token&&!current)throw new Error("Saved link not found.");
 const url=b.url?secureDestination(b.url):null,mode=current?(current.experience_id?"experience":"link"):String(b.mode);
 if(!["experience","link"].includes(mode))throw new Error("Choose link or experience.");
 if(mode==="link"&&!url)throw new Error("Add the HTTPS destination.");
 const statements=[];
 let experienceId=current?.experience_id||null;
 if(mode==="experience"){
   const owner=await db.prepare("SELECT id FROM taplex_users WHERE email=?").bind(email).first<{id:string}>();const ownerId=owner?.id||crypto.randomUUID();
   if(!owner)statements.push(db.prepare("INSERT INTO taplex_users(id,email,display_name) VALUES(?,?,?)").bind(ownerId,email,auth.user.displayName));
   experienceId=experienceId||crypto.randomUUID();const slug="experience-"+experienceId;
   const content=JSON.stringify({primaryCtaLabel:cleanSingleLine(b.buttonLabel,60)||"Continue",primaryCtaUrl:url||"",sections:[]});
   statements.push(db.prepare("INSERT INTO experiences(id,owner_user_id,slug,title,experience_type,status,description,content_json,published_at) VALUES(?,?,?,?,'general','published',?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,content_json=excluded.content_json,updated_at=CURRENT_TIMESTAMP").bind(experienceId,ownerId,slug,label,cleanSingleLine(b.description,4000),content));
 }
 if(current)statements.push(db.prepare("UPDATE setup_taps SET label=?,destination=? WHERE token=? AND owner_email=?").bind(label,mode==="link"?url:null,token,email));
 else statements.push(db.prepare("INSERT INTO setup_taps(token,label,owner_email,destination,experience_id) VALUES(?,?,?,?,?)").bind(token,label,email,mode==="link"?url:null,experienceId));
 await db.batch(statements);return Response.json({token,url:"https://taplex.co/x/"+token});
 }catch(e){return Response.json({error:e instanceof Error?e.message:"Could not save setup."},{status:400})}
}
