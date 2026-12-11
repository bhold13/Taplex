const PLAYER_HOST="bandcamp.com";

export function validBandcampPage(value:unknown){
 try{const u=new URL(String(value));return u.protocol==="https:"&&(u.hostname==="bandcamp.com"||u.hostname.endsWith(".bandcamp.com"))&&/^\/(album|track)\//.test(u.pathname)?u.toString():""}catch{return ""}
}
export function validBandcampEmbed(value:unknown){
 try{const u=new URL(String(value));return u.protocol==="https:"&&u.hostname===PLAYER_HOST&&u.pathname.startsWith("/EmbeddedPlayer/")?u.toString():""}catch{return ""}
}
export function embedFromCode(value:unknown){
 const code=String(value||"");const match=code.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i);return validBandcampEmbed(match?.[1]||code);
}

export function bandcampPageFromContent(content: Record<string, unknown>) {
 const candidates = [content.bandcampUrl, content.primaryCtaUrl, content.website,
   ...(Array.isArray(content.mediaLinks) ? content.mediaLinks.map(row => row?.url) : []),
   ...(Array.isArray(content.sections) ? content.sections.map(row => row?.url) : [])];
 return candidates.map(validBandcampPage).find(Boolean) || "";
}
export function bandcampIdFromHtml(html: string, page: string) {
 const decoded = html.replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, "&");
 const attribute = html.match(/data-tralbum="([\s\S]*?)"/i)?.[1];
 if (attribute) try {
   const data = JSON.parse(attribute.replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&"));
   const id = page.includes("/track/") ? data.current?.id : data.current?.id || data.album_id;
   if (/^\d+$/.test(String(id))) return String(id);
 } catch { /* Try the page's other metadata below. */ }
 return decoded.match(/\b(?:album_id|albumId)["']?\s*[:=]\s*["']?(\d+)/i)?.[1] || "";
}
