import {authorizeAdminApi} from "@/lib/admin";
import {secure424Choices,manageSecure424} from "@/lib/nfc-secure424-registration";
export const dynamic="force-dynamic";
export async function GET(request:Request){const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;try{return Response.json(await secure424Choices(),{headers:{"Cache-Control":"no-store"}});}catch{return Response.json({error:"Secure 424 destinations could not be loaded."},{status:503});}}
export async function POST(request:Request){const auth=await authorizeAdminApi(request);if(!auth.ok)return auth.response;try{return Response.json(await manageSecure424(await request.json(),auth.user,request),{headers:{"Cache-Control":"no-store"}});}catch(error){return Response.json({error:error instanceof Error?error.message:"Secure 424 action failed."},{status:400});}}
