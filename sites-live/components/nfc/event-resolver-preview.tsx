import Link from "next/link";

export default function EventResolverPreview({ eventCode, tagId, tagType, destination }: { eventCode: string; tagId: string; tagType: string; destination: string }) {
  const permanentUrl = `https://taplex.co/e/${eventCode}/${tagId}`;
  return <main className="event-resolver-preview"><section>
    <div className="event-preview-top"><Link href="/" className="event-wordmark">TAPLEX</Link><span><i /> SAFE PREVIEW</span></div>
    <p className="eyebrow"><span /> Event NFC resolver</p><h1>Ready to show.<br /><em>Safe to demo.</em></h1>
    <p>This preview resolves the live event setup without redirecting the browser or recording a tap.</p>
    <div className="event-preview-route"><span>PERMANENT NFC / QR URL</span><code>{permanentUrl}</code><div><b>{tagType.toUpperCase()} TAG</b><i>→</i><strong>{destination}</strong></div></div>
    <div className="event-preview-actions"><a className="button button-gold" href={destination}>Open current experience <span>→</span></a><Link className="button button-outline" href="/nfc-demo">Explore setup possibilities <span>↗</span></Link></div>
    <small>Event {eventCode} · Tag {tagId} · The permanent resolver remains unchanged when the destination changes.</small>
  </section></main>;
}
