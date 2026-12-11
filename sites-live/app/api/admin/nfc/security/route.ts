import {authorizeAdminApi} from "@/lib/admin";
import {securityDetails,securityAction} from "@/lib/nfc-security-admin";
export const dynamic="force-dynamic";
export async function GET(request:Request){const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;try{return Response.json(await securityDetails(new URL(request.url).searchParams.get("unitId")||""),{headers:{"Cache-Control":"no-store"}});}catch{return Response.json({error:"Security details unavailable."},{status:404});}}
export async function POST(request:Request){const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;try{return Response.json(await securityAction(await request.json(),auth.user.email,request),{headers:{"Cache-Control":"no-store"}});}catch(error){return Response.json({error:error instanceof Error?error.message:"Security action unavailable."},{status:400});}}
