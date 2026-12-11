import {provisioningJob,provisioningPlan,completeProvisioning} from "@/lib/nfc-security-admin";
export const dynamic="force-dynamic";
export async function GET(request:Request){try{return Response.json(provisioningPlan(await provisioningJob(request)),{headers:{"Cache-Control":"no-store"}});}catch{return Response.json({error:"Job unavailable or expired."},{status:403});}}
export async function POST(request:Request){try{return Response.json(await completeProvisioning(await provisioningJob(request),await request.json()),{headers:{"Cache-Control":"no-store"}});}catch{return Response.json({error:"Provisioning verification failed. Inspect the tag before retrying."},{status:409});}}
