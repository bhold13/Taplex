"use client";

import { FormEvent, useEffect, useState } from "react";
import QRCode from "qrcode";
import { readApiResponse } from "@/lib/client-response";

type Product = {
  id: string;
  serial_number: string;
  status: string;
  tap_count: number;
  last_tapped_at: string | null;
  product_type: string;
  color: string;
  profile_handle: string | null;
  permanent_url: string | null;
  experience_type: string;
  destination_id: string | null;
  destination_name: string | null;
  destination_type: string | null;
  destination_path: string | null;
  programming_status: string;
  writable_status: string;
  conversion_count: number;
  lead_count: number;
};
type OwnerProfile = { id: string; handle: string; displayName: string; published: boolean };

export default function MyNfcProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [profiles, setProfiles] = useState<OwnerProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [transferId, setTransferId] = useState<string | null>(null);
  const [disconnectProduct, setDisconnectProduct] = useState<Product | null>(null);
  const [disconnectConfirmation, setDisconnectConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    try {
      const response = await fetch("/api/profile/tags", { cache: "no-store" });
      const data = await readApiResponse<{ products?: Product[]; profiles?: OwnerProfile[] }>(response);
      if (!response.ok) throw new Error(data.error);
      setProducts(data.products || []); setProfiles(data.profiles || []);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Products could not be loaded."); }
    finally { setLoading(false); }
  }

  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, []);

  async function post(body: Record<string, unknown>) {
    const response = await fetch("/api/profile/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await readApiResponse<Record<string, unknown>>(response);
    if (!response.ok) throw new Error(data.error || "Product action could not be completed.");
    return data;
  }

  async function transfer(event: FormEvent<HTMLFormElement>, product: Product) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    try {
      const form = new FormData(event.currentTarget);
      const data = await post({ action: "transfer", unitId: product.id, recipientEmail: form.get("recipientEmail") });
      setMessage(String(data.message || "Transfer sent.")); setTransferId(null); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Transfer could not be started."); }
    finally { setBusy(false); }
  }

  async function connectProfile(product: Product, profileId: string) {
    setError(""); setMessage(""); setBusy(true);
    try {
      const data = await post({ action: "connect_profile", unitId: product.id, profileId });
      setMessage(`Product connected to ${String(data.publicPath || "your TapLex profile")}.`); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Connected profile could not be changed."); }
    finally { setBusy(false); }
  }

  async function saveDestination(event: FormEvent<HTMLFormElement>, product: Product) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const experienceType = String(form.get("experienceType") || "taplex_profile");
      const data = await post({
        action: "set_destination", unitId: product.id, experienceType, name: form.get("name"), profileId: form.get("profileId"),
        destination: form.get("destination"), experienceId: form.get("experienceId"), campaignId: form.get("campaignId"),
        music: {
          artistName: form.get("artistName"), songTitle: form.get("songTitle"), coverArtworkUrl: form.get("coverArtworkUrl"),
          audioUrl: form.get("audioUrl"), spotifyUrl: form.get("spotifyUrl"), appleMusicUrl: form.get("appleMusicUrl"),
          youtubeUrl: form.get("youtubeUrl"), soundcloudUrl: form.get("soundcloudUrl"), downloadUrl: form.get("downloadUrl"),
          downloadAllowed: form.get("downloadAllowed") === "on", fanCaptureMode: form.get("fanCaptureMode"), tipUrl: form.get("tipUrl"),
          merchandiseUrl: form.get("merchandiseUrl"), bookingUrl: form.get("bookingUrl"), releaseStatus: form.get("releaseStatus"),
          scheduledReleaseAt: form.get("scheduledReleaseAt"),
        },
      });
      setMessage(`Destination saved. The next tap will open ${String(data.publicPath || "the new experience")}.`); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Destination could not be saved."); }
    finally { setBusy(false); }
  }

  async function statusAction(product: Product, action: "activate" | "freeze" | "disable") {
    setError(""); setMessage(""); setBusy(true);
    try { await post({ action, unitId: product.id }); setMessage(`${product.serial_number} is now ${action === "activate" ? "active" : action === "freeze" ? "frozen" : "disabled"}.`); await load(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Status could not be changed."); }
    finally { setBusy(false); }
  }

  async function disconnectTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disconnectProduct || disconnectConfirmation !== "DISCONNECT") return;
    setError(""); setMessage(""); setBusy(true);
    try {
      const data = await post({ action: "disconnect", unitId: disconnectProduct.id, confirmation: disconnectConfirmation });
      setDisconnectProduct(null); setDisconnectConfirmation("");
      setMessage("Tag disconnected. Its next owner can sign in through the permanent tag link to connect their profile.");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Tag could not be disconnected."); }
    finally { setBusy(false); }
  }

  async function downloadQr(product: Product) {
    if (!product.permanent_url) return;
    const qrUrl = new URL(product.permanent_url);
    qrUrl.searchParams.set("source", "qr");
    const dataUrl = await QRCode.toDataURL(qrUrl.toString(), { width: 1200, margin: 4, errorCorrectionLevel: "H", color: { dark: "#090909", light: "#ffffff" } });
    const link = document.createElement("a"); link.href = dataUrl; link.download = `${product.serial_number.replace(/[^A-Za-z0-9._-]/g, "_")}.png`; link.click();
  }

  if (!loading && !products.length && !error && !message) return null;
  return <>
    <section className="editor-panel customer-nfc-panel" id="my-nfc">
      <div className="editor-panel-heading"><div><h2>My NFC products</h2><p>Control the next tap, matching QR, activation status, analytics, and secure ownership.</p></div><span>NFC CONTROL</span></div>
      {loading ? <p>Loading your products…</p> : null}
      {error ? <p className="module-error" role="alert">{error}</p> : null}
      {message ? <p className="module-success" role="status">{message}</p> : null}
      <div className="customer-nfc-list">{products.map((product) => <article key={product.id}>
        <span className="customer-nfc-mark">⌁</span>
        <div className="customer-nfc-main"><small>{product.color} {product.product_type}</small><b>{product.serial_number}</b><span>{product.status} · {product.tap_count} primary tap{product.tap_count === 1 ? "" : "s"} · {Number(product.conversion_count || 0)} conversions · {Number(product.lead_count || 0)} leads</span><small>{product.programming_status} · {product.writable_status}</small>
          {product.permanent_url ? <code>{product.permanent_url}</code> : <em>Legacy resolver is still valid on the physical tag, but its raw URL cannot be recovered for QR regeneration.</em>}
          {product.status === "active" && profiles.length ? <label className="customer-nfc-profile"><span>Quick-connect profile</span><select value={profiles.find((profile) => profile.handle === product.profile_handle)?.id || profiles[0]?.id || ""} onChange={(event) => void connectProfile(product, event.target.value)} disabled={busy}>{profiles.map((profile) => <option key={profile.id} value={profile.id}>@{profile.handle}</option>)}</select></label> : null}
        </div>
        <div className="customer-nfc-buttons">
          {product.permanent_url ? <button type="button" onClick={() => void downloadQr(product)}>QR ↓</button> : null}
          {product.profile_handle ? <a href={`/p/${product.profile_handle}`} target="_blank" rel="noreferrer">Open ↗</a> : null}
          <a href={`/api/profile/tags?unitId=${encodeURIComponent(product.id)}&analytics=1&export=csv`}>Analytics CSV</a>
          {product.status === "active" ? <><button type="button" onClick={() => void statusAction(product, "freeze")} disabled={busy}>Freeze</button><button type="button" onClick={() => void statusAction(product, "disable")} disabled={busy}>Disable</button><button type="button" onClick={() => setTransferId(transferId === product.id ? null : product.id)} disabled={busy}>Transfer</button></> : <button type="button" onClick={() => void statusAction(product, "activate")} disabled={busy}>Activate</button>}
          <button type="button" className="customer-nfc-disconnect" onClick={() => { setDisconnectProduct(product); setDisconnectConfirmation(""); setError(""); }} disabled={busy}>Disconnect Tag</button>
        </div>
        {transferId === product.id ? <form onSubmit={(event) => void transfer(event, product)}><label>Recipient email<input name="recipientEmail" type="email" required placeholder="newowner@example.com" /></label><button type="submit" disabled={busy}>Send secure invitation</button><small>They must authenticate with this email and accept. Until then, you remain the owner.</small></form> : null}
        <details className="customer-nfc-destination"><summary>Change destination or build an experience</summary><form onSubmit={(event) => void saveDestination(event, product)}><label>Experience name<input name="name" defaultValue={product.destination_name || "My TapLex Experience"} maxLength={100} required /></label><label>Type<select name="experienceType" defaultValue={product.destination_type || product.experience_type || "taplex_profile"}><option value="taplex_profile">TapLex profile</option><option value="music">Music experience</option><option value="event">Event page</option><option value="business_page">Business page</option><option value="product_page">Product page</option><option value="menu">Menu</option><option value="booking_page">Booking page</option><option value="lead_form">Lead form</option><option value="review_page">Review page</option><option value="internal_page">Internal TapLex page</option><option value="external_url">Approved external URL</option><option value="custom">Custom experience</option></select></label><label>TapLex profile<select name="profileId" defaultValue={profiles.find((profile) => profile.handle === product.profile_handle)?.id || profiles[0]?.id || ""}>{profiles.map((profile) => <option key={profile.id} value={profile.id}>@{profile.handle}</option>)}</select></label><label>Internal path or approved HTTPS URL<input name="destination" defaultValue={product.destination_path || ""} placeholder="/events/my-event or https://approved.example" /></label><label>Campaign ID<input name="campaignId" maxLength={100} placeholder="release-2026" /></label><fieldset><legend>Music experience fields</legend><input name="artistName" placeholder="Artist name" /><input name="songTitle" placeholder="Song title" /><input name="coverArtworkUrl" placeholder="Secure cover artwork URL" /><input name="audioUrl" placeholder="Secure audio URL" /><input name="spotifyUrl" placeholder="Spotify URL" /><input name="appleMusicUrl" placeholder="Apple Music URL" /><input name="youtubeUrl" placeholder="YouTube URL" /><input name="soundcloudUrl" placeholder="SoundCloud URL" /><input name="downloadUrl" placeholder="Approved download URL" /><label><input name="downloadAllowed" type="checkbox" /> Allow download</label><select name="fanCaptureMode" defaultValue="email"><option value="none">No fan capture</option><option value="email">Email</option><option value="sms">SMS</option><option value="both">Email and SMS</option></select><input name="tipUrl" placeholder="Tip/support URL" /><input name="merchandiseUrl" placeholder="Merchandise URL" /><input name="bookingUrl" placeholder="Booking URL" /><select name="releaseStatus" defaultValue="published"><option value="draft">Draft</option><option value="scheduled">Scheduled</option><option value="published">Published</option></select><input name="scheduledReleaseAt" type="datetime-local" /></fieldset><button type="submit" disabled={busy}>Save destination</button></form></details>
      </article>)}</div>
    </section>
    {disconnectProduct ? <div className="taplex-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDisconnectProduct(null); }}><section className="taplex-confirm-modal" role="dialog" aria-modal="true" aria-labelledby="disconnect-tag-title"><button className="taplex-modal-close" type="button" aria-label="Close disconnect dialog" onClick={() => setDisconnectProduct(null)} disabled={busy}>×</button><span className="taplex-modal-eyebrow">TAG OWNERSHIP</span><h2 id="disconnect-tag-title">Disconnect this tag?</h2><p>Your profile stays live. The next owner can sign in through the permanent NFC/QR link to connect their profile.</p><div className="taplex-warning-card"><b>{disconnectProduct.serial_number}</b><span>Disconnecting releases this tag for its next owner.</span></div><form onSubmit={(event) => void disconnectTag(event)}><label className="taplex-modal-field"><span>Type DISCONNECT to confirm</span><input autoFocus autoComplete="off" value={disconnectConfirmation} onChange={(event) => setDisconnectConfirmation(event.target.value)} /></label><div className="taplex-modal-actions"><button type="button" className="quiet" onClick={() => setDisconnectProduct(null)} disabled={busy}>Cancel</button><button type="submit" className="danger" disabled={busy || disconnectConfirmation !== "DISCONNECT"}>{busy ? "Disconnecting…" : "Disconnect Tag"}</button></div></form></section></div> : null}
  </>;
}
