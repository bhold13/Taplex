import Link from "next/link";
import { notFound } from "next/navigation";
import { getEventPage, normalizeEventCode } from "@/lib/event-nfc";

export const dynamic = "force-dynamic";

export default async function EventPage({ params }: { params: Promise<{ eventCode: string }> }) {
  const code = normalizeEventCode((await params).eventCode);
  if (!code) notFound();
  const event = await getEventPage(code);
  if (!event) notFound();
  const starts = event.start_date ? new Date(event.start_date).toLocaleString() : "Date coming soon";
  const ends = event.end_date ? new Date(event.end_date).toLocaleString() : "";
  return <main className="taplex-event-page"><header><Link href="/" className="event-wordmark">TAPLEX</Link><span>EVENT EXPERIENCE</span></header><section><p className="eyebrow"><span /> {event.client_name}</p><h1>{event.event_name}</h1><p className="taplex-event-code">Event code: {event.event_code}</p><div className="taplex-event-details"><article><small>Starts</small><b>{starts}</b></article>{ends ? <article><small>Ends</small><b>{ends}</b></article> : null}<article><small>Status</small><b>{event.status}</b></article></div><p className="taplex-event-note">This is the live TapLex event page. NFC tags can be added from the owner portal whenever you are ready.</p></section></main>;
}
