import { authorizeAdminApi } from "@/lib/admin";
import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase } from "@/lib/runtime";
import { requestMagicLink } from "@/lib/magic-auth";
export async function POST(request:Request){
 const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;
 try{
  await ensureDatabaseSchema();const b=await request.json() as {id?:string};
  const row=await requireDatabase().prepare("SELECT e.id,e.title,u.email FROM experiences e JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=?").bind(String(b.id||"")).first<{id:string;title:string;email:string}>();
  if(!row)return Response.json({error:"Experience not found."},{status:404});
  await requestMagicLink(row.email,"/client/experiences?experience="+encodeURIComponent(row.id),request,{experienceTitle:row.title});
  return Response.json({ok:true,email:row.email},{headers:{"Cache-Control":"no-store"}});
 }catch(e){return Response.json({error:e instanceof Error?e.message:"Could not send the access email."},{status:400});}
}
