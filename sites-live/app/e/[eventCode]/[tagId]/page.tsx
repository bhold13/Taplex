import { headers } from "next/headers";
import { redirect } from "next/navigation";
import EventResolverPreview from "@/components/nfc/event-resolver-preview";
import { eventTagIsAvailable, findEventTag, normalizeEventCode, normalizeTagId, recordEventTap, validatedEventDestination } from "@/lib/event-nfc";

export const dynamic = "force-dynamic";

export default async function EventResolver({ params, searchParams }: { params: Promise<{ eventCode: string; tagId: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { eventCode: rawCode, tagId: rawTag } = await params;
  const query = await searchParams;
  const preview = query.preview === "1";
  const eventCode = normalizeEventCode(rawCode); const tagId = normalizeTagId(rawTag);
  if (!eventCode || !tagId) return <Unavailable />;
  let tag = null;
  try {
    tag = await findEventTag(eventCode, tagId);
  } catch (error) { console.error("Event NFC resolver failed", error); }
  if (!tag || !eventTagIsAvailable(tag)) return <Unavailable />;
  const destination = validatedEventDestination(tag.destination_url ?? tag.default_destination, `/e/${eventCode}/${tagId}`) ?? "";
  if (!destination) return <Unavailable />;
  if (preview) return <EventResolverPreview eventCode={eventCode} tagId={tagId} tagType={tag.tag_type} destination={destination} />;
  // Logging is best-effort: a failed analytics write must never block the attendee.
  try { const incoming = await headers(); await recordEventTap(tag, new Request(`https://taplex.co/e/${eventCode}/${tagId}`, { headers: Object.fromEntries(incoming.entries()) }), destination); } catch (error) { console.error("Event NFC tap logging failed", error); }
  // next/navigation implements redirects by throwing an internal signal. Keep it
  // outside the failure boundary so an otherwise successful resolver redirects.
  redirect(destination);
}

function Unavailable() { return <main className="event-unavailable"><section><p className="eyebrow"><span /> TapLex Event NFC</p><h1>NFC Experience Unavailable</h1><p>This event experience is not currently available. Please contact event staff if you believe this is an error.</p></section></main>; }
