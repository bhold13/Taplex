import { authorizeAdminApi } from "@/lib/admin";
import { getMembershipSetup,updateMembershipSetup } from "@/lib/membership-setup";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;
 try{return Response.json(await getMembershipSetup(new URL(request.url).searchParams.get("program")||""),{headers:{"Cache-Control":"no-store"}})}
 catch(e){return Response.json({error:e instanceof Error?e.message:"Setup unavailable."},{status:400})}
}
export async function POST(request:Request){
 const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;
 try{return Response.json(await updateMembershipSetup(auth.user.email,await request.json()),{headers:{"Cache-Control":"no-store"}})}
 catch(e){console.error("Membership setup failed",e);return Response.json({error:e instanceof Error?e.message:"Could not save setup."},{status:400})}
}
