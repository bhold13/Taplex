"use client";

import { FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { readApiResponse } from "@/lib/client-response";

type Experience = {
  name: string;
  artistName: string;
  songTitle: string;
  coverArtworkUrl: string | null;
  audioUrl: string | null;
  spotifyUrl: string | null;
  appleMusicUrl: string | null;
  youtubeUrl: string | null;
  soundcloudUrl: string | null;
  downloadUrl: string | null;
  fanCaptureMode: string;
  tipUrl: string | null;
  merchandiseUrl: string | null;
  bookingUrl: string | null;
  scheduled: boolean;
  scheduledReleaseAt: string | null;
};

export default function MusicExperience({ experience, resolverToken }: { experience: Experience; resolverToken: string }) {
  const [channel, setChannel] = useState(experience.fanCaptureMode === "sms" ? "sms" : "email");
  const [contact, setContact] = useState("");
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);

  async function track(eventType: string, metadata: Record<string, unknown> = {}) {
    if (!resolverToken) return;
    try {
      await fetch("/api/nfc/events", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ resolverToken, eventType, metadata }) });
    } catch { /* CTA navigation must remain available when analytics is offline. */ }
  }

  async function signup(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/nfc/leads", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolverToken, channel, contact, consent }) });
      const data = await readApiResponse<{ saved?: boolean }>(response);
      if (!response.ok) throw new Error(data.error || "Your signup could not be saved.");
      setContact(""); setConsent(false); setMessage("You’re locked in. Watch your inbox for what’s next.");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Your signup could not be saved."); }
    finally { setBusy(false); }
  }

  function togglePlayback() {
    const player = audio.current;
    if (!player) return;
    if (player.paused) void player.play();
    else player.pause();
  }

  const fanCapture = experience.fanCaptureMode !== "none" && resolverToken;
  return <main className="music-nfc-shell">
    <div className="music-nfc-glow" aria-hidden="true" />
    <header><Link href="/" className="claim-brand"><span><img src="/taplex-logo.webp" alt="" /></span><b>TAPLEX</b></Link><small>MUSIC NFC EXPERIENCE</small></header>
    <section className="music-nfc-card">
      <div className="music-cover">{experience.coverArtworkUrl ? <img src={experience.coverArtworkUrl} alt={`${experience.songTitle} cover artwork`} /> : <div><span>T</span><small>TAPLEX MUSIC</small></div>}</div>
      <p className="eyebrow"><span /> Now connected</p>
      <h1>{experience.songTitle}</h1>
      <h2>{experience.artistName}</h2>
      {experience.scheduled ? <div className="music-release-note"><b>Release coming soon</b><span>{experience.scheduledReleaseAt ? new Date(experience.scheduledReleaseAt).toLocaleString() : "Stay tuned"}</span></div>
        : experience.audioUrl ? <div className="music-player"><button type="button" className="music-play-button" onClick={togglePlayback}><span>{playing ? "Pause" : "Play"}</span><b>{experience.songTitle}</b></button><audio ref={audio} controls preload="metadata" src={experience.audioUrl} onPlay={() => { setPlaying(true); void track("music_play", { source: "music_player" }); }} onPause={() => setPlaying(false)}>Your browser does not support audio playback.</audio></div> : null}
      <div className="music-platforms">
        <TrackedLink href={experience.spotifyUrl} label="Spotify" onTrack={() => track("stream_click", { platform: "spotify" })} />
        <TrackedLink href={experience.appleMusicUrl} label="Apple Music" onTrack={() => track("stream_click", { platform: "apple_music" })} />
        <TrackedLink href={experience.youtubeUrl} label="YouTube" onTrack={() => track("stream_click", { platform: "youtube" })} />
        <TrackedLink href={experience.soundcloudUrl} label="SoundCloud" onTrack={() => track("stream_click", { platform: "soundcloud" })} />
      </div>
      <div className="music-cta-grid">
        <TrackedLink href={experience.downloadUrl} label="Download" onTrack={() => track("download")} />
        <TrackedLink href={experience.tipUrl} label="Support this release" onTrack={() => track("tip_click")} />
        <TrackedLink href={experience.merchandiseUrl} label="Shop merchandise" onTrack={() => track("product_click")} />
        <TrackedLink href={experience.bookingUrl} label="Book the artist" onTrack={() => track("booking_click")} />
      </div>
      {fanCapture ? <form className="music-fan-form" onSubmit={signup}><div><span>STAY CONNECTED</span><h3>Tap in for the next release.</h3></div>{experience.fanCaptureMode === "both" ? <div className="music-channel"><button type="button" className={channel === "email" ? "active" : ""} onClick={() => setChannel("email")}>Email</button><button type="button" className={channel === "sms" ? "active" : ""} onClick={() => setChannel("sms")}>SMS</button></div> : null}<input type={channel === "email" ? "email" : "tel"} value={contact} onChange={(event) => setContact(event.target.value)} required maxLength={254} placeholder={channel === "email" ? "you@example.com" : "+1 323 555 0123"} /><label><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required /><span>I agree to receive updates and can unsubscribe anytime.</span></label><button type="submit" disabled={busy || !consent}>{busy ? "Saving…" : "Join the list"}</button>{message ? <p className="module-success" role="status">{message}</p> : null}{error ? <p className="module-error" role="alert">{error}</p> : null}</form> : null}
      <footer><span>Powered by TapLex</span><span>•</span><span>The Rolex of the Tap</span></footer>
    </section>
  </main>;
}

function TrackedLink({ href, label, onTrack }: { href: string | null; label: string; onTrack: () => Promise<void> }) {
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => void onTrack()}>{label}<span>↗</span></a> : null;
}
