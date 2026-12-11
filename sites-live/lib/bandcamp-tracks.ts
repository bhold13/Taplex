import { validBandcampPage } from "./bandcamp";

type BandcampTrack = { title: string; listeningUrl: string };

// Bandcamp publishes an ordered MusicRecording list in the album page's JSON-LD.
// Read metadata only; audio remains hosted by Bandcamp.
export function trackListFromBandcampHtml(html: string, pageUrl: string): BandcampTrack[] {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const script of scripts) {
    let document: Record<string, unknown>;
    try { document = JSON.parse(script[1]) as Record<string, unknown>; } catch { continue; }
    const list = document.track as { itemListElement?: Array<{ item?: { name?: unknown; "@id"?: unknown } }> } | undefined;
    const items = Array.isArray(list?.itemListElement) ? list.itemListElement : [];
    if (!items.length && document["@type"] === "MusicRecording") {
      items.push({ item: { name: document.name, "@id": document["@id"] } });
    }
    if (!items.length) continue;
    const tracks = items.slice(0, 100).map(({ item }) => {
      const title = typeof item?.name === "string" ? item.name.trim().slice(0, 180) : "";
      const rawUrl = typeof item?.["@id"] === "string" ? item["@id"] : "";
      const listeningUrl = validBandcampPage(rawUrl) && new URL(rawUrl).hostname === new URL(pageUrl).hostname ? rawUrl : "";
      return { title, listeningUrl };
    }).filter(track => track.title);
    if (tracks.length) return tracks;
  }
  // The embed metadata is available even when the album uses a different JSON-LD shape.
  const attribute = html.match(/data-tralbum=["']([\s\S]*?)["']/i)?.[1];
  if (attribute) {
    try {
      const decoded = attribute.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
      const data = JSON.parse(decoded) as {trackinfo?: Array<{title?: string; title_link?: string}>};
      return (data.trackinfo || []).slice(0,100).map(track => {
        const title = String(track.title || "").trim().slice(0,180);
        const raw = new URL(track.title_link || "", pageUrl).href;
        const listeningUrl = validBandcampPage(raw) && new URL(raw).hostname === new URL(pageUrl).hostname ? raw : "";
        return {title,listeningUrl};
      }).filter(track => track.title);
    } catch { /* Report an empty import instead of breaking the editor. */ }
  }
  return [];
}
