import { authorizeAdminApi } from "@/lib/admin";
import { workspaceData,mutateWorkspace } from "@/lib/experience-workspace";
export const dynamic="force-dynamic";
export async function GET(request:Request){const a=await authorizeAdminApi(request);if(!a.ok)return a.response;try{return Response.json(await workspaceData(new URL(request.url).searchParams.get("id")||""),{headers:{"Cache-Control":"no-store"}})}catch(e){console.error(e);return Response.json({error:"Experiences could not be loaded. Please try again."},{status:503})}}
export async function POST(request:Request){const a=await authorizeAdminApi(request);if(!a.ok)return a.response;try{return Response.json(await mutateWorkspace(a.user.email,await request.json(),request))}catch(e){console.error(e);return Response.json({error:e instanceof Error?e.message:"Could not save experience."},{status:400})}}
