"use client";

import { useMemo, useState } from "react";
import { readApiResponse } from "@/lib/client-response";
import { CONTACT_SOURCES, type ProfileContact, type ProfileContactDashboard } from "@/lib/profile-contacts";

export default function ProfileConnectionsList({ initialDashboard }: { initialDashboard: ProfileContactDashboard }) {
  const [contacts, setContacts] = useState(initialDashboard.contacts);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [emailConsent, setEmailConsent] = useState("");
  const [smsConsent, setSmsConsent] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [message, setMessage] = useState("");
  const [downloading, setDownloading] = useState(false);

  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    const fromTime = from ? Date.parse(`${from}T00:00:00`) : null;
    const toTime = to ? Date.parse(`${to}T23:59:59.999`) : null;
    return contacts.filter((contact) => {
      if (search && !`${contact.firstName} ${contact.lastName} ${contact.email} ${contact.phone} ${contact.socialPlatform} ${contact.socialHandle} ${contact.howWeMet} ${contact.message} ${contact.notes}`.toLowerCase().includes(search)) return false;
      if (source && contact.source !== source) return false;
      if (emailConsent && contact.emailConsent !== (emailConsent === "yes")) return false;
      if (smsConsent && contact.smsConsent !== (smsConsent === "yes")) return false;
      const createdAt = Date.parse(contact.createdAt);
      if (fromTime !== null && createdAt < fromTime) return false;
      if (toTime !== null && createdAt > toTime) return false;
      return true;
    }).sort((left, right) => (sort === "oldest" ? 1 : -1) * (Date.parse(left.createdAt) - Date.parse(right.createdAt)));
  }, [contacts, emailConsent, from, query, smsConsent, sort, source, to]);

  async function updateContact(contact: ProfileContact, action: "notes" | "unsubscribe_email" | "unsubscribe_sms", notes?: string) {
    setMessage("");
    const response = await fetch("/api/profile-connections", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: initialDashboard.profile.id, id: contact.id, action, notes }),
    });
    const data = await readApiResponse<{ notes?: string; unsubscribedAt?: string; channel?: string }>(response);
    if (!response.ok) {
      setMessage(data.error ?? "The connection could not be updated.");
      return;
    }
    setContacts((current) => current.map((item) => item.id !== contact.id ? item : action === "notes"
      ? { ...item, notes: data.notes ?? notes ?? "" }
      : action === "unsubscribe_email"
        ? { ...item, emailConsent: false, emailUnsubscribedAt: data.unsubscribedAt ?? new Date().toISOString() }
        : { ...item, smsConsent: false, smsUnsubscribedAt: data.unsubscribedAt ?? new Date().toISOString() }));
    setMessage(action === "notes" ? "Private note saved." : `${action === "unsubscribe_email" ? "Email" : "SMS"} marked unsubscribed.`);
  }

  const exportParams = new URLSearchParams({ profileId: initialDashboard.profile.id, sort });
  if (query) exportParams.set("q", query);
  if (source) exportParams.set("source", source);
  if (from) exportParams.set("from", from);
  if (to) exportParams.set("to", to);
  if (emailConsent) exportParams.set("emailConsent", emailConsent);
  if (smsConsent) exportParams.set("smsConsent", smsConsent);

  async function downloadContacts(all = false) {
    setDownloading(true); setMessage("");
    try {
      const params = all ? new URLSearchParams({profileId:initialDashboard.profile.id}) : exportParams;
      const response = await fetch(`/api/profile-connections/export?${params}`, {cache:"no-store"});
      if (!response.ok) throw new Error("Contacts could not be downloaded. Please try again.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a"); link.href = url;
      link.download = `${initialDashboard.profile.handle}-contacts-${new Date().toISOString().slice(0,10)}.csv`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
      setMessage("Contacts downloaded. Open the CSV in Excel or Google Sheets.");
    } catch(error) {setMessage(error instanceof Error ? error.message : "Download failed.");}
    finally {setDownloading(false);}
  }

  return <>
    <div className="contact-downloads"><button className="inbound-export" type="button" onClick={()=>void downloadContacts(true)} disabled={downloading || !contacts.length}>{downloading ? "Downloading…" : `Download all contacts (${contacts.length})`}</button><span>CSV for Excel or Google Sheets</span></div>
    <section className="inbound-analytics" aria-label="Connection activity">
      <article><small>Form views</small><b>{initialDashboard.analytics.views}</b></article>
      <article><small>Submissions</small><b>{initialDashboard.analytics.submissions}</b></article>
      <article><small>Successful connections</small><b>{initialDashboard.analytics.successfulConnections}</b></article>
      <article><small>Conversion rate</small><b>{initialDashboard.analytics.conversionRate}%</b></article>
    </section>

    <section className="inbound-toolbar">
      <label className="wide"><span>Search connections</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email, phone, how you met, or notes" /></label>
      <label><span>From</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label><span>To</span><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <label><span>Source</span><select value={source} onChange={(event) => setSource(event.target.value)}><option value="">All sources</option>{CONTACT_SOURCES.map((item) => <option key={item} value={item}>{sourceLabel(item)}</option>)}</select></label>
      <label><span>Email consent</span><select value={emailConsent} onChange={(event) => setEmailConsent(event.target.value)}><option value="">Any</option><option value="yes">Consented</option><option value="no">Not consented</option></select></label>
      <label><span>SMS consent</span><select value={smsConsent} onChange={(event) => setSmsConsent(event.target.value)}><option value="">Any</option><option value="yes">Consented</option><option value="no">Not consented</option></select></label>
      <label><span>Sort</span><select value={sort} onChange={(event) => setSort(event.target.value === "oldest" ? "oldest" : "newest")}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label>
      <button className="inbound-export" type="button" disabled={downloading || !filtered.length} onClick={()=>void downloadContacts()}>Download filtered contacts</button>
    </section>

    <div className="inbound-results-heading"><b>{filtered.length} connection{filtered.length === 1 ? "" : "s"}</b><span>Only you and authorized TapLex admins can access this list.</span></div>
    {message ? <p className="connections-message" role="status">{message}</p> : null}
    {filtered.length ? <section className="inbound-contact-list">{filtered.map((contact) => <article key={contact.id}>
      <div className="inbound-contact-head"><span className="connection-avatar">{contact.firstName.charAt(0).toUpperCase()}</span><div><small>Connected {formatDate(contact.createdAt)}</small><h2>{contact.firstName} {contact.lastName}</h2><p>{sourceLabel(contact.source)} · Last interaction {formatDate(contact.latestInteractionAt)}</p></div></div>
      <dl className="inbound-contact-details"><div><dt>Email</dt><dd>{contact.email || "Not provided"}</dd></div><div><dt>Phone</dt><dd>{contact.phone || "Not provided"}</dd></div><div><dt>Social</dt><dd>{contact.socialHandle ? `${socialLabel(contact.socialPlatform)} ${contact.socialHandle}` : "Not provided"}</dd></div><div><dt>How we met</dt><dd>{contact.howWeMet || "Not provided"}</dd></div><div><dt>Message</dt><dd>{contact.message || "No message"}</dd></div></dl>
      <div className="inbound-consent-row">
        <span className={contact.emailConsent ? "active" : ""}><b>Email</b>{contact.emailConsent ? `Consented ${formatDate(contact.emailConsentTimestamp)}` : contact.emailUnsubscribedAt ? `Unsubscribed ${formatDate(contact.emailUnsubscribedAt)}` : "No consent"}</span>
        <span className={contact.smsConsent ? "active" : ""}><b>SMS</b>{contact.smsConsent ? `Consented ${formatDate(contact.smsConsentTimestamp)}` : contact.smsUnsubscribedAt ? `Unsubscribed ${formatDate(contact.smsUnsubscribedAt)}` : "No consent"}</span>
      </div>
      <label className="inbound-notes"><span>Private notes</span><textarea defaultValue={contact.notes} maxLength={1000} placeholder="Add a private reminder about this connection" onBlur={(event) => void updateContact(contact, "notes", event.currentTarget.value)} /></label>
      <div className="inbound-contact-actions">{contact.email && contact.emailConsent ? <button type="button" onClick={() => void updateContact(contact, "unsubscribe_email")}>Mark email unsubscribed</button> : null}{contact.phone && contact.smsConsent ? <button type="button" onClick={() => void updateContact(contact, "unsubscribe_sms")}>Mark SMS unsubscribed</button> : null}</div>
    </article>)}</section> : <div className="connections-empty"><span>＋</span><h2>{contacts.length ? "No matches found" : "No connections yet"}</h2><p>{contacts.length ? "Adjust the search or filters to see more connections." : "Enable Join My Phone/Email List in your profile editor. New contacts will appear here securely."}</p></div>}
  </>;
}

function sourceLabel(source: string) {
  return source === "nfc" ? "NFC tap" : source === "qr" ? "QR scan" : source === "direct_profile" ? "Direct profile" : source === "custom_link" ? "Custom link" : source === "social" ? "Social" : "Unknown";
}

function socialLabel(platform: string) { return platform ? platform.charAt(0).toUpperCase() + platform.slice(1) : "Social"; }

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
}
