"use client";

import { useState } from "react";
import Link from "next/link";

const experienceResolver = "taplex.co/t/DemoTapLexExperience000000000001";

const scenarios = [
  {
    id: "event",
    tab: "Live event",
    kind: "Event resolver",
    resolver: "taplex.co/e/DEMO26/A001",
    destination: "/events/DEMO26/vip",
    eyebrow: "TAPLEX EVENT NFC",
    title: "VIP access, unlocked.",
    description: "Route a wristband, badge, table card, or sponsor activation to the right moment of the event.",
    actions: ["VIP itinerary", "Venue map", "Sponsor offer"],
    stat: "Privacy-safe tap analytics",
  },
  {
    id: "music",
    tab: "Music drop",
    kind: "Experience resolver",
    resolver: experienceResolver,
    destination: "/x/new-release",
    eyebrow: "EXCLUSIVE MUSIC EXPERIENCE",
    title: "Hear the release first.",
    description: "Send one permanent product to a song launch, pre-save, fan signup, merchandise, or support link.",
    actions: ["Play preview", "Join the list", "Support the release"],
    stat: "Streams, leads, and CTA clicks",
  },
  {
    id: "booking",
    tab: "Book a service",
    kind: "Experience resolver",
    resolver: experienceResolver,
    destination: "/p/creator#booking",
    eyebrow: "TAPLEX BOOKING EXPERIENCE",
    title: "Turn the introduction into a booking.",
    description: "Move a new connection from the chair, stage, or street straight into services, availability, and contact capture.",
    actions: ["View services", "Book now", "Save contact"],
    stat: "Bookings and qualified leads",
  },
  {
    id: "store",
    tab: "Brand storefront",
    kind: "Experience resolver",
    resolver: experienceResolver,
    destination: "/p/brand#store",
    eyebrow: "TAPLEX COMMERCE EXPERIENCE",
    title: "Make the product shoppable.",
    description: "Connect packaging, displays, cards, or apparel to a focused product story and buying path.",
    actions: ["Shop products", "Watch the story", "Request a quote"],
    stat: "Product clicks and purchases",
  },
] as const;

type ScenarioId = (typeof scenarios)[number]["id"];

export default function ResolverDemo() {
  const [activeId, setActiveId] = useState<ScenarioId>("event");
  const [tapCount, setTapCount] = useState(0);
  const active = scenarios.find((scenario) => scenario.id === activeId) ?? scenarios[0];

  function chooseScenario(id: ScenarioId) {
    setActiveId(id);
    setTapCount(0);
  }

  return <main className="resolver-demo-shell">
    <header className="resolver-demo-header">
      <Link className="resolver-demo-brand" href="/" aria-label="TapLex home"><span><img src="/taplex-logo.webp" alt="" /></span><b>TAPLEX</b></Link>
      <div><span className="resolver-live-dot" /> NFC RESOLVER DEMO</div>
      <Link href="/admin/event-nfc">Owner controls <span>↗</span></Link>
    </header>

    <section className="resolver-demo-workspace" aria-labelledby="resolver-demo-title">
      <div className="resolver-demo-intro">
        <p className="eyebrow"><span /> Events, creators & businesses</p>
        <h1 id="resolver-demo-title">One permanent tap.<br /><em>Endless experiences.</em></h1>
        <p>Choose a setup below, then simulate the tap. The NFC or QR address stays permanent while TapLex controls what opens next.</p>
      </div>

      <div className="resolver-demo-tabs" role="group" aria-label="Choose an NFC setup possibility">
        {scenarios.map((scenario) => <button key={scenario.id} type="button" className={active.id === scenario.id ? "active" : ""} aria-pressed={active.id === scenario.id} onClick={() => chooseScenario(scenario.id)}><span>{scenario.tab}</span><small>{scenario.kind}</small></button>)}
      </div>

      <div className="resolver-demo-grid">
        <section className="resolver-control-card" aria-label="Resolver routing demonstration">
          <div className="resolver-card-heading"><span>PERMANENT RESOLVER</span><b>Ready to tap</b></div>
          <code>{active.resolver}</code>
          <div className="resolver-route-flow" aria-label={`The resolver routes to ${active.destination}`}>
            <div><small>01</small><b>NFC / QR tap</b></div><span>→</span><div><small>02</small><b>TapLex resolves</b></div><span>→</span><div><small>03</small><b>{active.destination}</b></div>
          </div>
          <div className="resolver-control-copy"><span>{active.kind}</span><h2>{active.title}</h2><p>{active.description}</p></div>
          <button className="resolver-tap-button" type="button" onClick={() => setTapCount((count) => count + 1)}><span className="resolver-tap-icon">)))</span><b>{tapCount ? "Tap received — run it again" : "Simulate the NFC tap"}</b><small>No live destination data changes</small></button>
          {active.id === "event" ? <Link className="resolver-live-preview" href="/e/DEMO26/A001/preview">Open the live safe resolver preview <span>↗</span></Link> : <p className="resolver-demo-note">Experience routes shown here are presentation examples. Owner setup connects the permanent resolver to a real profile, release, booking page, or storefront.</p>}
        </section>

        <section className={`resolver-phone-preview resolver-phone-${active.id}`} aria-live="polite" aria-label={`${active.tab} destination preview`}>
          <div className="resolver-phone-top"><span>9:41</span><i /><span>5G</span></div>
          <div className="resolver-phone-screen">
            <div className="resolver-phone-status"><span className={tapCount ? "active" : ""} />{tapCount ? `TAP RESOLVED · ${tapCount}` : "WAITING FOR TAP"}</div>
            <div className="resolver-phone-mark">T</div>
            <small>{active.eyebrow}</small>
            <h2>{active.title}</h2>
            <p>{active.description}</p>
            <div className="resolver-phone-actions">{active.actions.map((action, index) => <span key={action}><small>0{index + 1}</small><b>{action}</b><i>→</i></span>)}</div>
            <div className="resolver-phone-metric"><span>MEASUREMENT</span><b>{active.stat}</b></div>
          </div>
        </section>
      </div>
    </section>

    <section className="resolver-possibilities" aria-labelledby="resolver-possibilities-title">
      <div><p className="eyebrow"><span /> Setup possibilities</p><h2 id="resolver-possibilities-title">Built for the moment<br /><em>you want to create.</em></h2></div>
      <div className="resolver-possibility-grid">
        <article><span>EVENTS</span><h3>Event activation system</h3><p>Attendee, VIP, vendor, speaker, sponsor, and staff tags with event-level defaults, tag-specific destinations, active dates, and live tap reporting.</p><ul><li>Wristbands, badges, table cards</li><li>Remote destination changes</li><li>Safe preview before showtime</li></ul></article>
        <article><span>EXPERIENCES</span><h3>Creator & business journeys</h3><p>One permanent product can open a profile, music campaign, booking flow, custom page, storefront, or approved external destination.</p><ul><li>Profile, music, booking, store</li><li>Lead and conversion capture</li><li>Update without reprogramming</li></ul></article>
      </div>
    </section>

    <section className="resolver-demo-cta">
      <p className="eyebrow"><span /> Build the next experience</p><h2>Show the tap.<br /><em>Sell the possibility.</em></h2><p>Use the owner control center for a real setup, or start a TapLex conversation for a custom event activation.</p>
      <div><Link className="button button-gold" href="/admin/event-nfc">Open Event NFC Control <span>→</span></Link><a className="button button-outline" href="mailto:bjholden13@gmail.com?subject=TapLex%20NFC%20Experience%20Setup">Plan a custom experience <span>↗</span></a></div>
    </section>
  </main>;
}
