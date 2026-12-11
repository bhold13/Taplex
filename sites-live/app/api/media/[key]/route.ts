import { requireBucket } from "@/lib/runtime";

const SAFE_IMAGE_KEY = /^[0-9a-f-]{36}\.(?:jpg|png|webp|mp3|wav|ogg|mp4|webm)$/;

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ key: string }> }) {
  const { key } = await context.params;
  if (!SAFE_IMAGE_KEY.test(key)) return new Response("Not found", { status: 404 });

  const range=request.headers.get("range");
  const object = await requireBucket().get(key,range?{range:request.headers}:undefined);
  if (!object) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("ETag", object.httpEtag);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Accept-Ranges","bytes");
  if(object.range && "offset" in object.range && "length" in object.range && object.range.length!==undefined){
    const offset=object.range.offset||0;
    headers.set("Content-Range",`bytes ${offset}-${offset+object.range.length-1}/${object.size}`);
    headers.set("Content-Length",String(object.range.length));
    return new Response(object.body,{status:206,headers});
  }
  return new Response(object.body, { headers });
}
