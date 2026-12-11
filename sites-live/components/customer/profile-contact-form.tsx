"use client";

import { useEffect, useState, type FormEvent } from "react";
import { readApiResponse } from "@/lib/client-response";
import type { ContactSource } from "@/lib/profile-contacts";
import type { ProfileContactSettings } from "@/lib/profile-model";

export default function ProfileContactForm({ profileId, profileName, settings, source, mode = "join" }: { profileId: string; profileName: string; settings: ProfileContactSettings; source: ContactSource; mode?: "join" | "exchange" }) {
  const [state, setState] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  useEffect(() => {
    void fetch("/api/public/profile-connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "view", profileId, source }),
    }).catch(() => undefined);
  }, [profileId, source]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement=event.currentTarget;
    setState("sending");
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/public/profile-connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: mode === "exchange" ? "exchange" : "submit",
          profileId,
          source,
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          email: form.get("email"),
          phone: form.get("phone"),
          socialPlatform: form.get("socialPlatform"),
          socialHandle: form.get("socialHandle"),
          howWeMet: form.get("howWeMet"),
          message: form.get("message"),
          emailConsent: form.get("emailConsent") === "on",
          smsConsent: form.get("smsConsent") === "on",
          website: form.get("website"),
        }),
      });
      const data = await readApiResponse<{ profileName?: string }>(response);
      if (!response.ok) throw new Error(data.error ?? "Your information could not be shared.");
      setState("success");
      setMessage(`You’re connected! Your information was shared securely with ${data.profileName || profileName}.`);
      formElement.reset();
      setEmail("");
      setPhone("");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Your information could not be shared.");
    }
  }

  return <section className="public-module public-contact-capture" id={mode === "exchange" ? `exchange-contact-${profileId}` : "join-list"}>
    <div className="public-module-heading"><span>{mode === "exchange" ? "Exchange contacts" : settings.title}</span><small>Private & secure</small></div>
    <p className="public-contact-description">{mode === "exchange" ? `Share your details with ${profileName}. No TapLex account required.` : settings.description}</p>
    {state === "success" ? <div className="public-contact-success" role="status"><span>✓</span><h3>You’re connected</h3><p>{message}</p>{mode === "exchange" ? <p>You can save this profile’s contact using the Save to phone button above.</p> : null}<button type="button" onClick={() => { setState("idle"); setMessage(""); }}>Add another contact</button></div> : <form className="public-contact-form" onSubmit={submit}>
      <div className="public-contact-fields">
        <label><span>First name <b>Required</b></span><input name="firstName" autoComplete="given-name" maxLength={80} required /></label>
        {settings.showLastName ? <label><span>Last name <em>Optional</em></span><input name="lastName" autoComplete="family-name" maxLength={80} /></label> : null}
      </div>
      <div className="public-contact-fields">
        <label><span>Email <em>Optional</em></span><input name="email" type="email" inputMode="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label><span>Phone <em>Optional</em></span><input name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
      </div>
      <p className="public-contact-method-note">Add at least one valid contact method: email or phone.</p>
      <div className="public-contact-fields"><label><span>One social platform <em>Optional</em></span><select name="socialPlatform" defaultValue="instagram"><option value="instagram">Instagram</option><option value="tiktok">TikTok</option><option value="linkedin">LinkedIn</option><option value="x">X</option><option value="facebook">Facebook</option><option value="youtube">YouTube</option><option value="threads">Threads</option><option value="other">Other</option></select></label><label><span>Username <em>Optional</em></span><input name="socialHandle" maxLength={80} autoCapitalize="none" autoCorrect="off" placeholder="@username" /></label></div>
      {settings.showHowWeMet ? <label><span>How we met <em>Optional</em></span><input name="howWeMet" maxLength={180} placeholder="Event, referral, appointment…" /></label> : null}
      {settings.showMessage ? <label><span>Message <em>Optional</em></span><textarea name="message" maxLength={1000} placeholder={`Leave a quick note for ${profileName}`} /></label> : null}
      <label className="public-contact-honeypot" aria-hidden="true"><span>Website</span><input name="website" tabIndex={-1} autoComplete="off" /></label>
      <div className="public-contact-consents">
        {settings.showEmailConsent ? <label className={!email ? "muted" : ""}><input name="emailConsent" type="checkbox" disabled={!email} /><span>I agree to receive email updates from {profileName}. I can unsubscribe at any time.</span></label> : null}
        {settings.showSmsConsent ? <label className={!phone ? "muted" : ""}><input name="smsConsent" type="checkbox" disabled={!phone} /><span>I agree to receive text updates from {profileName}. Message frequency varies; message and data rates may apply. Reply STOP to opt out.</span></label> : null}
      </div>
      {message ? <p className="public-contact-error" role="alert">{message}</p> : null}
      <button className="public-contact-submit" type="submit" disabled={state === "sending"}>{state === "sending" ? "Connecting securely…" : mode === "exchange" ? "Send my contact" : "Join the list"}<span>→</span></button>
      <small className="public-contact-footnote">Your details go only to this profile owner and authorized TapLex admins. TapLex will not automatically send marketing messages.</small>
    </form>}
  </section>;
}
