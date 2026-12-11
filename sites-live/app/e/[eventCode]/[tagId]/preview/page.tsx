import EventResolverPreview from "@/components/nfc/event-resolver-preview";
import { eventTagIsAvailable, findEventTag, normalizeEventCode, normalizeTagId, validatedEventDestination } from "@/lib/event-nfc";

export const dynamic = "force-dynamic";

export default async function EventSafePreview({ params }: { params: Promise<{ eventCode: string; tagId: string }> }) {
  const { eventCode: rawCode, tagId: rawTag } = await params;
  const eventCode = normalizeEventCode(rawCode);
  const tagId = normalizeTagId(rawTag);
  if (!eventCode || !tagId) return <Unavailable />;
  let tag = null;
  try {
    tag = await findEventTag(eventCode, tagId);
  } catch (error) {
    console.error("Event NFC safe preview failed", error);
  }
  if (!tag || !eventTagIsAvailable(tag)) return <Unavailable />;
  const destination = validatedEventDestination(tag.destination_url ?? tag.default_destination, `/e/${eventCode}/${tagId}`);
  if (!destination) return <Unavailable />;
  return <EventResolverPreview eventCode={eventCode} tagId={tagId} tagType={tag.tag_type} destination={destination} />;
}

function Unavailable() {
  return <main className="event-unavailable"><section><p className="eyebrow"><span /> TapLex Event NFC</p><h1>Preview Unavailable</h1><p>This event tag is not active or its destination is not ready yet.</p></section></main>;
}
