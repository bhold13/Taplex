import { authorizeProfileApi } from "@/lib/profile-auth";
import { embedFromCode,validBandcampEmbed,validBandcampPage,bandcampIdFromHtml } from "@/lib/bandcamp";
import { trackListFromBandcampHtml } from "@/lib/bandcamp-tracks";

export async function POST(request:Request){
 const auth=await authorizeProfileApi(request);if(!auth.ok)return auth.response;
 try{
  const body=await request.json() as {url?:string;embedCode?:string};
  const pasted=embedFromCode(body.embedCode);
  const page=validBandcampPage(body.url) || validBandcampPage(String(body.embedCode || "").match(/<a\b[^>]*href=["']([^"']+)["']/i)?.[1]);
  if(!page){if(pasted)return Response.json({embedUrl:pasted,tracks:[]});throw new Error("Paste an official HTTPS Bandcamp album or track URL.");}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  let response:Response;
  try { response=await fetch(page,{redirect:"manual",signal:controller.signal,headers:{"User-Agent":"TapLex/1.0 Bandcamp embed resolver"}}); }
  finally { clearTimeout(timer); }
  if(!response.ok)throw new Error("Bandcamp did not return the album page. Use the embed-code fallback below.");
  const length=Number(response.headers.get("content-length")||0);if(length>1_500_000)throw new Error("That page is too large to inspect safely. Use Bandcamp embed code instead.");
  const html=(await response.text()).slice(0,1_500_000);
  const tracks=trackListFromBandcampHtml(html,page);
  const direct=html.match(/https:\/\/bandcamp\.com\/EmbeddedPlayer\/[^"'<>\s]+/i)?.[0]?.replace(/&amp;/g,"&");
  if(pasted||validBandcampEmbed(direct))return Response.json({embedUrl:pasted||direct,pageUrl:page,tracks});
  const id=bandcampIdFromHtml(html,page);
  if(!id)throw new Error("Automatic embed lookup was unavailable. In Bandcamp choose Share/Embed, copy the player code, and paste it below.");
  return Response.json({embedUrl:`https://bandcamp.com/EmbeddedPlayer/${page.includes("/track/")?"track":"album"}=${id}/size=large/bgcol=080808/linkcol=d5ad4d/artwork=small/transparent=true/`,pageUrl:page,tracks});
 }catch(error){return Response.json({error:error instanceof Error?error.message:"Bandcamp player could not be resolved."},{status:400})}
}
