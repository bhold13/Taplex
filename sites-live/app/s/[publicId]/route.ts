import {resolveSecure424} from "@/lib/nfc-secure424-resolver";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{publicId:string}>}){return resolveSecure424(request,(await params).publicId);}
