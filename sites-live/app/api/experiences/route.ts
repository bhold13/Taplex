import {mutateWorkspace} from "@/lib/experience-workspace";
import { authorizeProfileApi } from "@/lib/profile-auth";
import { listOwnerExperiences, saveExperience, getOwnerExperience } from "@/lib/experiences";

export async function GET(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  return Response.json({ experiences: await listOwnerExperiences(auth.user.email) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await authorizeProfileApi(request);
  if (!auth.ok) return auth.response;
  try { return Response.json({ experience: await saveExperience(auth.user.email, await request.json()) }); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Experience could not be saved." }, { status: 400 }); }
}

export async function DELETE(request:Request){
 const auth=await authorizeProfileApi(request);if(!auth.ok)return auth.response;
 try{
  const body=await request.json() as {id?:string;confirmation?:string};
  if(!body.id||!await getOwnerExperience(auth.user.email,body.id))return Response.json({error:"Experience not found."},{status:404});
  return Response.json(await mutateWorkspace(auth.user.email,{id:body.id,action:"delete",confirmation:body.confirmation},request),{headers:{"Cache-Control":"no-store"}});
 }catch(error){return Response.json({error:error instanceof Error?error.message:"Experience could not be deleted."},{status:400});}
}
