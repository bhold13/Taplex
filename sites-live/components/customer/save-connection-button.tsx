"use client";

import Link from "next/link";
import { useState } from "react";
import { readApiResponse } from "@/lib/client-response";
import ProfileContactForm from "@/components/customer/profile-contact-form";
import type { ProfileContactSettings } from "@/lib/profile-model";
import type { ContactSource } from "@/lib/profile-contacts";

export default function SaveConnectionButton({ handle, profileId, profileName, signedIn, source, settings }: { handle: string; profileId: string; profileName: string; signedIn: boolean; source: ContactSource; settings: ProfileContactSettings }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");
  const [showGuestForm, setShowGuestForm] = useState(false);

  async function saveAccountExchange() {
    setState("saving"); setMessage("");
    try {
      const response = await fetch("/api/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handle }) });
      const data = await readApiResponse<{ message?: string }>(response);
      if (!response.ok) throw new Error(data.error ?? "Could not exchange contacts.");
      setState("saved"); setMessage(data.message ?? "Contacts exchanged.");
    } catch (error) {
      setState("error"); setMessage(error instanceof Error ? error.message : "Could not exchange contacts.");
    }
  }

  return <div className="public-save-connection-wrap">
    <button className="public-save-connection" type="button" onClick={() => setShowGuestForm(value => !value)} aria-expanded={showGuestForm} aria-controls={`exchange-contact-${profileId}`}><span aria-hidden="true">⇄</span> Exchange contacts</button>
    <a className="public-save-phone" href={`/p/${handle}/contact`}><span aria-hidden="true">↓</span> Save {profileName.split(" ")[0] || "contact"} to phone</a>
    {showGuestForm ? <div className="public-exchange-panel">
      {signedIn ? <button className="public-save-connection" type="button" onClick={() => void saveAccountExchange()} disabled={state === "saving" || state === "saved"}>{state === "saving" ? "Exchanging…" : state === "saved" ? "Contacts exchanged" : "Exchange using my TapLex profile"}</button> : null}
      <ProfileContactForm profileId={profileId} profileName={profileName} settings={settings} source={source} mode="exchange" />
    </div> : null}
    {signedIn && message ? <small className={state} role="status">{message} {state === "saved" ? <Link href="/connections">View connections</Link> : null}</small> : null}
  </div>;
}
