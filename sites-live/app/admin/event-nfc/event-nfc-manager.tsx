"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { readApiResponse } from "@/lib/client-response";

type EventRecord = { event_code: string; event_name: string; client_name: string; status: string; tag_count: number; active_tags: number; tap_count: number };
type Tag = { tag_id: string; tag_type: string; status: string; destination_url: string | null; nfc_uid: string | null; tap_count: number; last_tapped_at: string | null };
type Stats = { total_taps: number; unique_visitors: number; unique_tags: number; last_tap: string | null };
type EventDraft = { eventCode:string; eventName:string; clientName:string; defaultDestination:string; startDate:string; endDate:string; status:string };
const emptyEvent: EventDraft = { eventCode:"",eventName:"",clientName:"",defaultDestination:"",startDate:"",endDate:"",status:"draft" };

export default function EventNfcManager() {
  const searchParams = useSearchParams();
  const [showRemoved, setShowRemoved] = useState(false);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [eventCode, setEventCode] = useState("");
  const [event, setEvent] = useState<Record<string, unknown> | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [stats, setStats] = useState<Stats>({ total_taps: 0, unique_visitors: 0, unique_tags: 0, last_tap: null });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [destinationDrafts, setDestinationDrafts] = useState<Record<string, string>>({});
  const [eventDraft, setEventDraft] = useState<EventDraft>(emptyEvent);

  const loadEvents = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/event-nfc", { cache: "no-store" });
      const data = await readApiResponse<{ events?: EventRecord[] }>(response);
      if (!response.ok) throw new Error(data.error);
      const next = data.events || [];
      setEvents(next);
      setEventCode((current) => current || next[0]?.event_code || "");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load Event NFC."); }
  }, []);

  const loadEvent = useCallback(async (code: string) => {
    if (!code) { setEvent(null); setTags([]); setDestinationDrafts({}); return; }
    try {
      const response = await fetch(`/api/admin/event-nfc?eventCode=${encodeURIComponent(code)}`, { cache: "no-store" });
      const data = await readApiResponse<{ event?: Record<string, unknown>; tags?: Tag[]; stats?: Stats }>(response);
      if (!response.ok) throw new Error(data.error);
      const nextTags = data.tags || [];
      setEvent(data.event || null); setTags(nextTags); setDestinationDrafts(Object.fromEntries(nextTags.map((tag) => [tag.tag_id, tag.destination_url || ""]))); setStats(data.stats || { total_taps: 0, unique_visitors: 0, unique_tags: 0, last_tap: null });
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load this event."); }
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => void loadEvents(), 0); return () => window.clearTimeout(timer); }, [loadEvents]);
  useEffect(() => { const requested = searchParams.get("event"); if (requested) setEventCode(requested.toUpperCase()); }, [searchParams]);
  useEffect(() => { const timer = window.setTimeout(() => void loadEvent(eventCode), 0); return () => window.clearTimeout(timer); }, [eventCode, loadEvent]);

  async function createEvent(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault(); setBusy("event"); setError(""); setMessage("");
    const code = eventDraft.eventCode.trim().toUpperCase();
    if (code && !/^[A-Z0-9]{3,24}$/.test(code)) { setBusy(""); setError("Use 3 to 24 letters or numbers for the event code."); return; }
    if (!eventDraft.eventName.trim() || !eventDraft.clientName.trim()) { setBusy(""); setError("Add the event name and client or organization."); return; }
    if (eventDraft.defaultDestination.trim() && !(/^(\/|https:\/\/)/i.test(eventDraft.defaultDestination.trim()))) { setBusy(""); setError("Use a TapLex path beginning with / or a secure HTTPS destination."); return; }
    if (!eventDraft.startDate || !eventDraft.endDate || new Date(eventDraft.endDate) <= new Date(eventDraft.startDate)) { setBusy(""); setError("Choose a valid start and end date, with the end after the start."); return; }
    try {
      const response = await fetch("/api/admin/event-nfc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "create_event", eventCode: code, eventName: eventDraft.eventName, clientName: eventDraft.clientName,
        status: eventDraft.status, startDate: eventDraft.startDate, endDate: eventDraft.endDate, defaultDestination: eventDraft.defaultDestination,
      }) });
      const data = await readApiResponse<{ eventCode?: string }>(response);
      if (!response.ok || !data.eventCode) throw new Error(data.error);
      setEventDraft(emptyEvent); setEventCode(data.eventCode); window.history.replaceState(null, "", `/admin/event-nfc?event=${encodeURIComponent(data.eventCode)}`); await loadEvents(); setMessage(`${data.eventCode} is created. Its event page is ready to view before you add tags.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Event could not be created."); }
    finally { setBusy(""); }
  }

  async function createTag(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const formElement = formEvent.currentTarget;
    if (!eventCode) { setError("Choose an event before adding a tag."); return; }
    setBusy("tag"); setError(""); setMessage("");
    const form = new FormData(formElement);
    const tagId = String(form.get("tagId") || "").trim().toUpperCase();
    const destinationUrl = String(form.get("destinationUrl") || "").trim();
    if (!/^[A-Z0-9_-]{1,32}$/.test(tagId)) { setBusy(""); setError("Use up to 32 letters, numbers, hyphens, or underscores for the tag ID."); return; }
    if (destinationUrl && !/^(\/|https:\/\/)/i.test(destinationUrl)) { setBusy(""); setError("Use a TapLex path beginning with / or a secure HTTPS destination for the tag link."); return; }
    try {
      const response = await fetch("/api/admin/event-nfc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "create_tag", eventCode, tagId, tagType: form.get("tagType"), status: "active",
        destinationUrl, nfcUid: form.get("nfcUid"),
      }) });
      const data = await readApiResponse<{ resolverUrl?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      formElement.reset();
      await Promise.all([loadEvent(eventCode), loadEvents()]);
      setMessage(`Event tag created: ${data.resolverUrl}`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Event tag could not be created."); }
    finally { setBusy(""); }
  }

  async function createBatch(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const form = formEvent.currentTarget;
    if (!eventCode) { setError("Choose an event before creating bands."); return; }
    const values = new FormData(form);
    const count = Number(values.get("count"));
    if (!Number.isInteger(count) || count < 1 || count > 100) { setError("Create between 1 and 100 bands at a time."); return; }
    setBusy("batch"); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/event-nfc", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "create_tag_batch", eventCode, count, prefix: String(values.get("prefix") || "").trim().toUpperCase(), tagType: values.get("tagType"),
      }) });
      const data = await readApiResponse<{ count?: number; firstTagId?: string; lastTagId?: string }>(response);
      if (!response.ok) throw new Error(data.error);
      await Promise.all([loadEvent(eventCode), loadEvents()]);
      setMessage(`${data.count} event bands ready (${data.firstTagId} to ${data.lastTagId}). Open a tag preview before writing its permanent URL to a band.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Bands could not be created."); }
    finally { setBusy(""); }
  }

  async function update(tag: Tag, patch: Record<string, unknown>) {
    setBusy(tag.tag_id); setError(""); setMessage("");
    try {
      const response = await fetch("/api/admin/event-nfc", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventCode, tagId: tag.tag_id, ...patch }) });
      const data = await readApiResponse<Record<string, never>>(response);
      if (!response.ok) throw new Error(data.error);
      setMessage(`${tag.tag_id} updated without changing its permanent NFC URL.`); await loadEvent(eventCode);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Update failed."); }
    finally { setBusy(""); }
  }

  async function removeRecord(tagId?: string) {
    const name = tagId || eventCode;
    if (!window.confirm(`Remove ${name}? ${tagId ? "This tag" : "All bands for this event"} will stop resolving. History is preserved and the code stays reserved.`)) return;
    setBusy(name);setError("");setMessage("");
    try { const response=await fetch("/api/admin/event-nfc",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({eventCode,tagId,confirmation:name})});const data=await readApiResponse(response);if(!response.ok)throw new Error(data.error);await Promise.all([loadEvents(),loadEvent(eventCode)]);setMessage(`${name} removed. History preserved.`); }
    catch(e){setError(e instanceof Error?e.message:"Removal failed.")}finally{setBusy("")}
  }
  return <main className="event-admin">
    <header><p className="eyebrow"><span /> Owner portal</p><h1>EVENT & EXPERIENCE SETUP</h1><p>Create one event page, make a set of NFC bands, then track taps by audience. Your bands keep the same URL when you change their destination.</p><div className="event-admin-quicklinks"><Link href="/admin">← Owner control center</Link><Link href="/nfc-demo">Presentation demo <span>↗</span></Link><Link href="/e/DEMO26/A001/preview">Live safe preview <span>↗</span></Link></div></header>
    {error ? <p className="event-admin-error" role="alert">{error}</p> : null}{message ? <p className="module-success" role="status">{message}</p> : null}
    <label><input type="checkbox" checked={showRemoved} onChange={e=>setShowRemoved(e.target.checked)}/> Show removed events and tags</label>
    <section className="event-admin-forms">
      <form onSubmit={createEvent} noValidate><h2>1. Create event page</h2><label>Custom event code (optional)<input name="eventCode" maxLength={24} placeholder="Generated automatically" value={eventDraft.eventCode} onChange={e=>setEventDraft(v=>({...v,eventCode:e.target.value}))}/></label><label>Event name<input name="eventName" required maxLength={120} placeholder="Event name" value={eventDraft.eventName} onChange={e=>setEventDraft(v=>({...v,eventName:e.target.value}))}/></label><label>Client / organization<input name="clientName" required maxLength={120} placeholder="Client or organization" value={eventDraft.clientName} onChange={e=>setEventDraft(v=>({...v,clientName:e.target.value}))}/></label><label>Event page link <input value={eventDraft.eventCode.trim() ? `/events/${eventDraft.eventCode.trim().toUpperCase()}` : "/events/YOUR-EVENT-CODE"} readOnly aria-label="Generated event page link" /></label><label>Custom destination <small>Optional</small><input name="defaultDestination" maxLength={2048} placeholder="Leave blank to use the TapLex event page" value={eventDraft.defaultDestination} onChange={e=>setEventDraft(v=>({...v,defaultDestination:e.target.value}))}/></label><label>Starts<input name="startDate" type="datetime-local" required value={eventDraft.startDate} onChange={e=>setEventDraft(v=>({...v,startDate:e.target.value}))}/></label><label>Ends<input name="endDate" type="datetime-local" required value={eventDraft.endDate} onChange={e=>setEventDraft(v=>({...v,endDate:e.target.value}))}/></label><label>Status<select name="status" value={eventDraft.status} onChange={e=>setEventDraft(v=>({...v,status:e.target.value}))}><option value="draft">Draft</option><option value="active">Active</option></select></label><p className="event-form-hint">Create this one time. TapLex automatically makes <code>/events/YOUR-EVENT-CODE</code> the default NFC destination unless you add an approved secure HTTPS link.</p><button disabled={busy === "event"}>{busy === "event" ? "Creating…" : "Create event page"}</button></form>
      <form onSubmit={createTag}><h2>Add tag to event</h2><label>Event<select value={eventCode} onChange={(eventInput) => setEventCode(eventInput.target.value)} required><option value="">Choose event</option>{events.filter(item=>showRemoved || item.status!=="closed").map((item) => <option key={item.event_code} value={item.event_code}>{item.event_code} · {item.event_name}</option>)}</select></label><label>Tag ID<input name="tagId" required maxLength={32} placeholder="A001" /></label><label>Audience / tag type<select name="tagType" defaultValue="attendee"><option>attendee</option><option>vip</option><option>vendor</option><option>speaker</option><option>sponsor</option><option>staff</option></select></label><label>Tag-specific destination<input name="destinationUrl" maxLength={2048} placeholder="Optional — inherits event link" /></label><label>NFC UID <small>Inventory only</small><input name="nfcUid" maxLength={100} placeholder="Optional chip reference" /></label><p className="event-form-hint">Leave the destination blank to use the event default. Add one to give this audience or tag its own experience.</p><button disabled={!eventCode || busy === "tag"}>{busy === "tag" ? "Creating…" : "Create permanent event tag"}</button></form>
      <form onSubmit={createBatch}><h2>2. Make event bands</h2><p className="event-form-hint">Create up to 100 numbered event tags at once. Each gets a permanent TapLex URL and inherits the event destination. Tap counts appear below after guests use the bands.</p><label>Event<select value={eventCode} onChange={input=>setEventCode(input.target.value)} required><option value="">Choose event</option>{events.filter(item=>showRemoved || item.status!=="closed").map(item=><option key={item.event_code} value={item.event_code}>{item.event_name} · {item.event_code}</option>)}</select></label><label>How many bands<input name="count" type="number" min="1" max="100" defaultValue="25" required/></label><label>Band ID prefix<input name="prefix" pattern="[A-Za-z0-9][A-Za-z0-9_-]*" maxLength={26} defaultValue="A" required placeholder="A"/></label><label>Audience<select name="tagType" defaultValue="attendee"><option value="attendee">Attendees</option><option value="vip">VIP</option><option value="vendor">Vendors</option><option value="speaker">Speakers</option><option value="sponsor">Sponsors</option><option value="staff">Staff</option></select></label><p className="event-form-hint">With prefix A, the first bands are A001, A002, A003. Existing IDs are skipped. Program each band with its own <code>taplex.co/e/EVENT/ID</code> URL from the list below.</p><button disabled={!eventCode || busy === "batch"}>{busy === "batch" ? "Making bands…" : "Create numbered event bands"}</button></form>
    </section>
    {event ? <><section className="event-stats"><article><small>Primary Taps</small><b>{Number(stats.total_taps || 0)}</b></article><article><small>Unique Visitors</small><b>{Number(stats.unique_visitors || 0)}</b></article><article><small>Tags Tapped</small><b>{Number(stats.unique_tags || 0)}</b></article><article><small>Active Tags</small><b>{tags.filter((tag) => tag.status === "active").length}</b></article><article><small>Last Tap</small><b>{stats.last_tap ? new Date(stats.last_tap).toLocaleString() : "—"}</b></article></section><section className="event-tag-table"><div className="event-table-title"><div><h2>{String(event.event_name)}</h2><p>Event page: <Link href={`/events/${eventCode}`} target="_blank" rel="noreferrer"><code>taplex.co/events/{eventCode}</code> ↗</Link></p><p>Permanent NFC base: <code>https://taplex.co/e/{eventCode}/TAG-ID</code></p></div><div className="event-owner-actions"><Link className="button button-gold" href={`/events/${eventCode}`} target="_blank" rel="noreferrer">View event page ↗</Link><span>{String(event.status)}</span><button disabled={!!busy || event.status === "closed"} onClick={()=>void removeRecord()}>Remove event</button></div></div><div className="event-tag-head"><span>Tag ID</span><span>Type</span><span>Status</span><span>Tap Count</span><span>Last Tap</span><span>Destination link</span><span>Actions</span></div>{tags.filter(tag=>showRemoved || tag.status!=="retired").map((tag) => { const eventDefault = String(event.default_destination); const draft = destinationDrafts[tag.tag_id] ?? tag.destination_url ?? ""; return <div className="event-tag-row" key={tag.tag_id}><div className="event-tag-identity"><b>{tag.tag_id}</b><code>/e/{eventCode}/{tag.tag_id}</code><Link href={`/e/${eventCode}/${tag.tag_id}/preview`} target="_blank" rel="noreferrer">Safe preview ↗</Link></div><span>{tag.tag_type}</span><span>{tag.status}</span><span>{tag.tap_count}</span><span>{tag.last_tapped_at ? new Date(tag.last_tapped_at).toLocaleString() : "—"}</span><label className="event-destination-field"><span>{tag.destination_url ? "Tag-specific link" : "Using event default"}</span><input aria-label={`Destination for ${tag.tag_id}`} value={draft} placeholder={`Inherited: ${eventDefault}`} onChange={(input) => setDestinationDrafts((current) => ({ ...current, [tag.tag_id]: input.target.value }))} /></label><div className="event-row-actions"><button disabled={busy === tag.tag_id || draft === (tag.destination_url || "")} onClick={() => void update(tag, { destinationUrl: draft })}>{busy === tag.tag_id ? "Checking…" : "Save link"}</button><button className="quiet" disabled={!!busy || tag.status === "retired"} onClick={()=>void removeRecord(tag.tag_id)}>Remove tag</button><button className="quiet" disabled={busy === tag.tag_id} onClick={() => void update(tag, { status: tag.status === "active" ? "inactive" : "active" })}>{tag.status === "active" ? "Deactivate" : "Activate"}</button></div></div>; })}</section></> : <section className="event-tag-table"><p className="admin-empty">Create or choose an event to manage its NFC tags.</p></section>}
    <p className="event-admin-note">Changing the destination never changes the permanent NFC URL programmed on the chip.</p>
  </main>;
}
