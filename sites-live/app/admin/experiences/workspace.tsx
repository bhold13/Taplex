"use client";
import { bandcampPageFromContent } from "@/lib/bandcamp";
import {
  ProjectQr,
  ProjectSchedules,
  ProjectMediaUpload,
  ProjectResource,
} from "./project-tools";
import { parseProjectSchedules } from "@/lib/project-schedules";
import AdminRecordSearch from "./record-search";
import NfcInventoryManager from "@/components/admin/nfc-inventory-manager";
import { FormEvent, useEffect, useState, useRef } from "react";
import { ExperienceContactSettings, ExperienceContactInbox } from "@/components/customer/experience-contact-settings";
import { InviteExperienceClient } from "@/components/customer/client-experience-access";
import ExperienceLayoutEditor from "@/components/customer/experience-layout-editor";
import ExperienceDestination from "@/components/customer/experience-destination";
import { experienceLinkErrors } from "@/lib/experience-links";
import { PhotoField } from "@/components/customer/experience-studio";
import MembershipWorkspace from "@/app/admin/memberships/membership-workspace";
type Row = Record<string, any>;
const types = [
  ["general", "Experience"],
  ["event", "Event"],
  ["membership", "Membership"],
  ["music", "Music Release"],
  ["business", "Business Page"],
  ["product", "Product Launch"],
  ["booking", "Booking Experience"],
  ["campaign", "NFC Campaign"],
  ["link", "Custom Experience"],
];
const journey = [
  "Overview",
  "Content",
  "Membership / Access",
  "Store / Products",
  "Booking",
  "NFC",
  "Scheduling",
  "Review",
];

const sectionTypes = [
  "hero",
  "about",
  "track",
  "player",
  "gallery",
  "video",
  "performer",
  "vendor",
  "schedule",
  "products",
  "membership",
  "booking",
  "contact",
  "lead",
  "links",
  "support",
  "custom",
];
const empty = () => ({
  title: "",
  subtitle: "",
  description: "",
  experienceType: "general",
  status: "draft",
  profileId: "",
  heroImage: "",
  logo: "",
  startDate: "",
  endDate: "",
  content: {
    destinationMode: "page",
    destinationUrl: "",
    primaryCtaLabel: "Continue",
    primaryCtaUrl: "",
    sections: [],
  } as Row,
});
export default function ExperienceWorkspace() {
  const [data, setData] = useState<Row | null>(null),
    [id, setId] = useState(""),
    [draft, setDraft] = useState<Row>(empty),
    [tab, setTab] = useState("Overview"),
    [creating, setCreating] = useState(false),
    [step, setStep] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [query, setQuery] = useState(""),
    [revision, setRevision] = useState(0),
    [bandcampCode, setBandcampCode] = useState("");
  const [kind, setKind] = useState("event"),
    [target, setTarget] = useState(""),
    [eventCode, setEventCode] = useState(""),
    [tagId, setTagId] = useState(""),
    [destination, setDestination] = useState(""),
    [fieldErrors, setFieldErrors] = useState<Record<string, string>>({}),
    [eventSearch, setEventSearch] = useState(""),
    [membershipId, setMembershipId] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false),
    [confirmation, setConfirmation] = useState("");
  const [pendingDelete,setPendingDelete]=useState("");
  useEffect(()=>{if(pendingDelete&&id===pendingDelete&&data?.experience?.id===pendingDelete){setConfirmation("");setDeleteOpen(true);setPendingDelete("");}},[pendingDelete,id,data?.experience?.id]);
  const deleteDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=deleteDialog.current;if(deleteOpen)dialog?.showModal();return()=>dialog?.close();},[deleteOpen]);
  const loadedId = useRef("");
  const trackImportAttempt = useRef("");
  const albumPageUrl = bandcampPageFromContent(draft.content || {});
  useEffect(() => {
    if (tab !== "Tracks & Stories" || !id || !data?.experience || busy || draft.experienceType !== "music" || draft.content.tracks?.length || !albumPageUrl) return;
    const key = id + ":" + albumPageUrl;
    if (trackImportAttempt.current === key || albumPageUrl !== bandcampPageFromContent(data.experience.content || {})) return;
    trackImportAttempt.current = key;
    void resolveBandcamp();
  }, [tab, id, data?.experience, busy, draft.experienceType, draft.content.tracks?.length, albumPageUrl]);
  const submitting = useRef(false);
  const creationKey = useRef("");
  useEffect(() => {
    setId(new URLSearchParams(window.location.search).get("id") || "");
    setMembershipId(
      new URLSearchParams(window.location.search).get("membership") || "",
    );
    if (new URLSearchParams(window.location.search).get("create") === "1") {
      setCreating(true);
      setStep(1);
    }
  }, []);
  useEffect(() => {
    const c = new AbortController();
    fetch(
      "/api/admin/experiences" + (id ? "?id=" + encodeURIComponent(id) : ""),
      { cache: "no-store", signal: c.signal },
    )
      .then(async (r) => {
        const d = (await r.json()) as Row;
        if (!r.ok) throw new Error(d.error);
        setData(d);
        if (d.experience && loadedId.current !== id) {
          setDraft(d.experience);
          loadedId.current = id;
        }
        if (!eventCode && d.connections) {
          const event = d.events.find((e: Row) =>
            d.connections.some((c: Row) => c.event_id === e.id),
          );
          if (event) setEventCode(event.event_code);
        }
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => c.abort();
  }, [id, revision]);
  function open(value: string) {
    setMembershipId("");
    loadedId.current = "";
    setEventCode("");
    setTagId("");
    setDestination("");
    setId(value);
    setData(null);
    setCreating(false);
    setTab("Overview");
    setError("");
    setMessage("");
    window.history.replaceState(
      null,
      "",
      value
        ? "/admin/experiences?id=" + encodeURIComponent(value)
        : "/admin/experiences",
    );
  }
  function openMembership(value: string) {
    setMembershipId(value);
    setId("");
    setCreating(false);
    setError("");
    setMessage("");
    window.history.replaceState(
      null,
      "",
      value
        ? "/admin/experiences?membership=" + encodeURIComponent(value)
        : "/admin/experiences",
    );
  }
  async function act(body: Row) {
    if (submitting.current) return;
    if (body.action === "save") {
      if (!id) {
        creationKey.current ||= crypto.randomUUID();
        body.creationKey = creationKey.current;
      }
      const issues = experienceLinkErrors(body.content || {});
      try {
        parseProjectSchedules(body.content?.projectSchedules);
      } catch (e) {
        issues.schedules = e instanceof Error ? e.message : "Check schedules.";
      }
      if (!String(body.title || "").trim())
        issues.title = "Add an experience name.";
      setFieldErrors(issues);
      if (Object.keys(issues).length) {
        const key = Object.keys(issues)[0];
        setTab(
          key === "schedules"
            ? "Scheduling"
            : key === "title"
              ? "Overview"
              : key.startsWith("section-")
                ? "Content"
                : key==="destinationUrl"?"Resolver destination":"Page links",
        );
        setError(issues[key]);
        setTimeout(
          () => document.getElementById("experience-" + key)?.focus(),
          0,
        );
        return;
      }
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const r = await fetch("/api/admin/experiences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...body }),
        }),
        d = (await r.json()) as Row;
      if (!r.ok) throw new Error(d.error || "Save failed.");
      if (d.deleted) {
        open("");
        setDeleteOpen(false);
        setConfirmation("");
        setMessage("Experience deleted. Connected resources were preserved.");
        return d;
      }
      if (d.id && d.id !== id) {
        creationKey.current = "";
        open(d.id);
        setTab(
          creating && !["music", "product"].includes(draft.experienceType)
            ? "Content"
            : "Overview",
        );
      } else {
        if (body.action === "status")
          setDraft((v) => ({ ...v, status: body.status }));
        if (d.experience) {
          setDraft(d.experience);
          loadedId.current = id;
        }
        setRevision((v) => v + 1);
      }
      if (d.eventCode) {
        setEventCode(d.eventCode);
        setTab("NFC");
      }
      setCreating(false);
      setMessage(
        d.resolverUrl
          ? "Saved. Permanent NFC URL: " + d.resolverUrl
          : body.action === "save" && body.status === "published"
            ? "SUCCESSFULLY PUBLISHED. View Live, edit, or manage tags below."
            : "Saved. Your experience is up to date.",
      );
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  function field(key: string, value: unknown) {
    setDraft((d) => ({ ...d, [key]: value }));
  }
  function content(key: string, value: unknown) {
    setDraft((d) => ({ ...d, content: { ...d.content, [key]: value } }));
  }
  const activeJourney =
    draft.experienceType === "music"
      ? [
          "Overview",
          "Album Player",
          "Tracks & Stories",
          "Photos & BTS",
          "Videos & Links",
          "Store / Products",
          "Design & Preview",
          "NFC",
          "Review",
        ]
      : draft.experienceType === "product"
        ? [
            "Overview",
            "Story & Making",
            "Photos & Videos",
            "Care & Links",
            "Store / Products",
            "Design & Preview",
            "NFC",
            "Review",
          ]
        : draft.experienceType === "event"
          ? [
              "Overview",
              "Content",
              "Events",
              "Membership / Access",
              "Store / Products",
              "Booking",
              "NFC",
              "Scheduling",
              "Review",
            ]
          : journey;
  const focusedCreation = ["music", "product"].includes(draft.experienceType);
  function changeRow(
    key: string,
    index: number,
    fieldName: string,
    value: unknown,
  ) {
    const list = Array.isArray(draft.content?.[key]) ? draft.content[key] : [];
    content(
      key,
      list.map((row: Row, i: number) =>
        i === index ? { ...row, [fieldName]: value } : row,
      ),
    );
  }
  function addRow(key: string, row: Row) {
    content(key, [
      ...(Array.isArray(draft.content?.[key]) ? draft.content[key] : []),
      { id: crypto.randomUUID(), enabled: true, ...row },
    ]);
  }
  function moveRow(key: string, a: number, b: number) {
    const list = [
      ...(Array.isArray(draft.content?.[key]) ? draft.content[key] : []),
    ];
    if (b < 0 || b >= list.length) return;
    const [row] = list.splice(a, 1);
    list.splice(b, 0, row);
    content(key, list);
  }
  async function resolveBandcamp() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/experiences/bandcamp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: albumPageUrl,
            embedCode: bandcampCode || draft.content.bandcampEmbedUrl,
          }),
        }),
        result = (await r.json()) as Row;
      if (!r.ok) throw new Error(result.error || "Player could not be added.");
      const imported = Array.isArray(result.tracks) ? result.tracks as Array<{ title: string; listeningUrl: string }> : [];
      const existing = Array.isArray(draft.content.tracks) ? draft.content.tracks as Row[] : [];
      const tracks = imported.length ? [
        ...imported.map((track, index) => {
          const previous = existing.find(row => row.listeningUrl && row.listeningUrl === track.listeningUrl)
            || existing.find(row => String(row.title || "").toLowerCase() === track.title.toLowerCase())
            || (existing[index] && !existing[index].title ? existing[index] : undefined);
          return { ...(previous || {}), id: previous?.id || crypto.randomUUID(), enabled: previous?.enabled !== false,
            title: previous?.title || track.title, listeningUrl: previous?.listeningUrl || track.listeningUrl };
        }),
        ...existing.filter(row => row.title && !imported.some(track => track.listeningUrl === row.listeningUrl || track.title.toLowerCase() === String(row.title).toLowerCase())),
      ] : existing;
      const next = { ...draft, content: { ...draft.content, bandcampEmbedUrl: result.embedUrl,
        bandcampUrl: result.pageUrl || draft.content.bandcampUrl, tracks } };
      setDraft(next);
      const saved = await act({ ...next, action: "save" });
      if (!saved) throw new Error("Player and songs are in this editor, but saving failed. Use Save changes before leaving.");
      if (tracks.length) setTab("Tracks & Stories");
      setMessage(imported.length
        ? `Player and ${imported.length} songs saved. Add a story to any song below.`
        : "Player saved. Bandcamp did not provide song names. Add the album URL and try importing again, or add songs manually.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Player could not be added.");
    } finally {
      setBusy(false);
    }
  }
  const destinationPages = [
    ...(data?.events || []).map((e: Row) => ({
      label: "Event: " + e.event_name,
      path: "/events/" + e.event_code,
    })),
    ...(data?.programs || []).map((p: Row) => ({
      label: "Membership: " + p.name,
      path: "/m/" + p.slug,
    })),
    ...(data?.stores || []).flatMap((s: Row) => [
      { label: "Profile: " + s.display_name, path: "/p/" + s.handle },
      { label: "Store: " + s.display_name, path: "/p/" + s.handle + "#store" },
    ]),
  ];
  const connections: Row[] = data?.connections || [];
  const connected = (key: string) =>
    connections.filter((c) => c[key] && (key !== "event_id" || !c.unit_id));
  const programs = connected("program_id")
    .map((c) => data?.programs.find((p: Row) => p.id === c.program_id))
    .filter(Boolean);
  const events = connected("event_id")
    .map((c) => data?.events.find((p: Row) => p.id === c.event_id))
    .filter(Boolean);
  const tagRows = connected("tag_id")
    .map((c) => data?.tags.find((p: Row) => p.id === c.tag_id))
    .filter(Boolean);
  const sections: Row[] = draft.content?.sections || [];
  function sectionChange(i: number, key: string, value: unknown) {
    content(
      "sections",
      sections.map((s, j) => (i === j ? { ...s, [key]: value } : s)),
    );
  }
  function move(a: number, b: number) {
    if (
      !Number.isInteger(a) ||
      a < 0 ||
      a >= sections.length ||
      b < 0 ||
      b >= sections.length
    )
      return;
    const next = [...sections],
      [s] = next.splice(a, 1);
    next.splice(b, 0, s);
    content("sections", next);
  }
  async function copy(v: string) {
    try {
      await navigator.clipboard.writeText(v);
      setMessage("Link copied.");
    } catch {
      setMessage("Select and copy this link: " + v);
    }
  }
  const ownerStores = (data?.stores || []).filter(
    (s: Row) =>
      String(s.owner_email).toLowerCase() ===
      String(data?.ownerEmail).toLowerCase(),
  );
  const options: Row[] =
    (
      {
        event: data?.events,
        membership: data?.programs,
        product: (data?.products || []).filter((p: Row) =>
          ownerStores.some((s: Row) => s.id === p.profile_id),
        ),
        booking: data?.assets,
        store: ownerStores,
        experience: data?.experiences,
      } as Row
    )[kind] || [];
  function submit(e: FormEvent<HTMLFormElement>, action: string) {
    e.preventDefault();
    const formElement = e.currentTarget;
    void act({ ...Object.fromEntries(new FormData(formElement)), action });
  }
  const details = (
    <><div className="xw-grid">
      <label>
        Name (required)
        <input
          id="experience-title"
          required
          value={draft.title}
          onChange={(e) => field("title", e.target.value)}
        />
      </label>
      <label>
        Client / organization
        <input
          value={draft.subtitle}
          onChange={(e) => field("subtitle", e.target.value)}
        />
      </label>
      {!id ? (
        <label>
          Owner / client store
          <select
            value={draft.profileId || ""}
            onChange={(e) => field("profileId", e.target.value)}
          >
            <option value="">My account / new client</option>
            {data?.stores.map((s: Row) => (
              <option key={s.id} value={s.id}>
                {s.display_name} · {s.handle}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>Owner: {data?.ownerEmail}</p>
      )}
      {!id && !draft.profileId ? (
        <label>
          Client owner email (optional)
          <input
            type="email"
            value={draft.ownerEmail || ""}
            onChange={(e) => field("ownerEmail", e.target.value)}
            placeholder="Leave blank for my account"
          />
        </label>
      ) : null}
      <label>
        Visibility
        <select
          value={draft.visibility || "public"}
          onChange={(e) => field("visibility", e.target.value)}
        >
          <option value="public">Public</option>
          <option value="private">Private, owner and entitled members</option>
        </select>
      </label>
      <label>
        Description
        <textarea
          value={draft.description}
          onChange={(e) => field("description", e.target.value)}
        />
      </label>
      <label>
        Starts
        <input
          type="datetime-local"
          value={draft.startDate?.slice(0, 16) || ""}
          onChange={(e) => field("startDate", e.target.value)}
        />
      </label>
      <label>
        Ends
        <input
          type="datetime-local"
          value={draft.endDate?.slice(0, 16) || ""}
          onChange={(e) => field("endDate", e.target.value)}
        />
      </label>
      <label>
        Location
        <input
          value={draft.content?.venue || ""}
          onChange={(e) => content("venue", e.target.value)}
        />
      </label>
    </div><PhotoField label="Client logo" value={draft.logo || ""} onChange={(v) => field("logo", v)}/><ExperienceContactSettings content={draft.content || {}} onChange={content}/></>
  );
  const focusedCreationDetails = (
    <>
      <div className="xw-grid">
        {draft.experienceType === "music" ? (
          <>
            <label>
              Release title (required)
              <input
                id="experience-title"
                required
                value={draft.title}
                onChange={(e) => {
                  field("title", e.target.value);
                  content("releaseName", e.target.value);
                }}
                placeholder="It’s a Great Day to Be Great"
              />
            </label>
            <label>
              Artist name (required)
              <input
                required
                value={draft.content.artistName || draft.subtitle}
                onChange={(e) => {
                  field("subtitle", e.target.value);
                  content("artistName", e.target.value);
                }}
                placeholder="B-Hold da General"
              />
            </label>
            <label>
              Release type
              <select
                value={draft.content.releaseType || "album"}
                onChange={(e) => content("releaseType", e.target.value)}
              >
                <option value="single">Single</option>
                <option value="ep">EP</option>
                <option value="album">Album</option>
                <option value="deluxe">
                  Deluxe / Behind-the-Scenes Edition
                </option>
              </select>
            </label>
            <label>
              Optional release date
              <input
                type="date"
                value={draft.content.releaseDate || ""}
                onChange={(e) => content("releaseDate", e.target.value)}
              />
            </label>
            <label className="wide">
              Short introduction
              <textarea
                value={draft.content.releaseIntroduction || ""}
                onChange={(e) => content("releaseIntroduction", e.target.value)}
                placeholder="Introduce the release in a few sentences."
              />
            </label>
            <label className="wide">
              Story behind this release
              <textarea
                value={draft.content.releaseStory || ""}
                onChange={(e) => content("releaseStory", e.target.value)}
                placeholder="What inspired this project?"
              />
            </label>
            <label className="wide">
              Main album or streaming link
              <input
                type="url"
                value={draft.content.primaryCtaUrl || ""}
                onChange={(e) => content("primaryCtaUrl", e.target.value)}
                placeholder="https://bholddageneral1.bandcamp.com/album/..."
              />
            </label>
          </>
        ) : (
          <>
            <label>
              Product or garment name (required)
              <input
                id="experience-title"
                required
                value={draft.title}
                onChange={(e) => field("title", e.target.value)}
              />
            </label>
            <label>
              Brand or designer
              <input
                value={draft.content.brandName || draft.subtitle}
                onChange={(e) => {
                  field("subtitle", e.target.value);
                  content("brandName", e.target.value);
                }}
              />
            </label>
            <label>
              Collection, optional
              <input
                value={draft.content.collection || ""}
                onChange={(e) => content("collection", e.target.value)}
              />
            </label>
            <label className="wide">
              Short introduction
              <textarea
                value={draft.content.productIntroduction || ""}
                onChange={(e) => content("productIntroduction", e.target.value)}
              />
            </label>
          </>
        )}
        <label>
          Owner / client store
          <select
            value={draft.profileId || ""}
            onChange={(e) => field("profileId", e.target.value)}
          >
            <option value="">My account / new client</option>
            {data?.stores.map((s: Row) => (
              <option key={s.id} value={s.id}>
                {s.display_name} · {s.handle}
              </option>
            ))}
          </select>
        </label>
        {!draft.profileId ? (
          <label>
            Client owner email, optional
            <input
              type="email"
              value={draft.ownerEmail || ""}
              onChange={(e) => field("ownerEmail", e.target.value)}
              placeholder="Leave blank for my account"
            />
          </label>
        ) : null}
      </div>
      <PhotoField
        label={draft.experienceType === "music" ? "Cover art" : "Main photo"}
        value={draft.heroImage || ""}
        onChange={(value) => field("heroImage", value)}
      />
    </>
  );
  return (
    <main className="xw">
      <header className="xw-header">
        <div>
          <a href="/admin">← Admin dashboard</a>
          <a className="button" href="/admin/manage">
            Edit &amp; delete dashboard
          </a>
          <a className="button" href="/admin?tab=nfc">Create an NFC batch without a project</a>
          <p className="eyebrow">CREATE → CONNECT → PUBLISH → TAP</p>
          <h1>TapLex projects</h1>
        </div>
        <button
          onClick={() => {
            open("");
            setDraft(empty());
            setCreating(true);
            setStep(1);
          }}
          disabled={busy}
        >
          + Start new TapLex project
        </button>
      </header>
      {id&&data?.experience?<div className="xw-actions project-quick-actions"><button type="button" disabled={busy} onClick={()=>{setConfirmation("");setDeleteOpen(true);}}>Delete this project…</button><small>Checks connected tags and resources before deletion.</small></div>:null}
      {error ? (
        <p className="event-admin-error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="module-success" role="status">
          {message}
        </p>
      ) : null}
      {!data ? <p>Loading experiences…</p> : null}
      {id &&
      data?.experience &&
      draft.experienceType === "music" &&
      tab === "Overview" ? (
        <section className="xw-panel type-editor">
          <h2>Music Release Overview</h2>
          <p>
            Music publishes without an event, venue, event date, or event code.
          </p>
          <div className="xw-grid">
            <label>
              Release title
              <input
                value={draft.content.releaseName || draft.title || ""}
                onChange={(e) => {
                  field("title", e.target.value);
                  content("releaseName", e.target.value);
                }}
              />
            </label>
            <label>
              Artist name
              <input
                value={draft.content.artistName || draft.subtitle || ""}
                onChange={(e) => content("artistName", e.target.value)}
              />
            </label>
            <label>
              Release type
              <select
                value={draft.content.releaseType || "album"}
                onChange={(e) => content("releaseType", e.target.value)}
              >
                <option value="single">Single</option>
                <option value="ep">EP</option>
                <option value="album">Album</option>
                <option value="deluxe">
                  Deluxe / Behind-the-Scenes Edition
                </option>
              </select>
            </label>
            <label>
              Release date, optional
              <input
                type="date"
                value={draft.content.releaseDate || ""}
                onChange={(e) => content("releaseDate", e.target.value)}
              />
            </label>
            <label>
              Short introduction
              <textarea
                value={draft.content.releaseIntroduction || ""}
                onChange={(e) => content("releaseIntroduction", e.target.value)}
              />
            </label>
            <label>
              The story behind this release
              <textarea
                value={draft.content.releaseStory || ""}
                onChange={(e) => content("releaseStory", e.target.value)}
              />
            </label>
            <label>
              Main album / streaming link
              <input
                type="url"
                value={draft.content.primaryCtaUrl || ""}
                onChange={(e) => content("primaryCtaUrl", e.target.value)}
              />
            </label>
            <label>
              Credits and collaborators
              <textarea
                value={draft.content.credits || ""}
                onChange={(e) => content("credits", e.target.value)}
              />
            </label>
          </div>
          <PhotoField
            label="Cover art"
            value={draft.heroImage || ""}
            onChange={(v) => field("heroImage", v)}
          />
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save overview
          </button>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "product" &&
      tab === "Overview" ? (
        <section className="xw-panel type-editor">
          <h2>Product Details</h2>
          <div className="xw-grid">
            <label>
              Product or garment name
              <input
                value={draft.title || ""}
                onChange={(e) => field("title", e.target.value)}
              />
            </label>
            <label>
              Brand / designer
              <input
                value={draft.content.brandName || draft.subtitle || ""}
                onChange={(e) => content("brandName", e.target.value)}
              />
            </label>
            <label>
              Collection, optional
              <input
                value={draft.content.collection || ""}
                onChange={(e) => content("collection", e.target.value)}
              />
            </label>
            <label>
              Short introduction
              <textarea
                value={draft.content.productIntroduction || ""}
                onChange={(e) => content("productIntroduction", e.target.value)}
              />
            </label>
          </div>
          <PhotoField
            label="Main product photo"
            value={draft.heroImage || ""}
            onChange={(v) => field("heroImage", v)}
          />
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save product details
          </button>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "music" &&
      tab === "Album Player" ? (
        <section className="xw-panel type-editor">
          <h2>Album Player</h2>
          <p>
            Paste a Bandcamp album or song URL. TapLex adds the player and fills
            in song names and individual links when Bandcamp provides them.
          </p>
          <label>
            Bandcamp album or track URL
            <input
              type="url"
              value={albumPageUrl}
              onChange={(e) => content("bandcampUrl", e.target.value)}
              placeholder="https://artist.bandcamp.com/album/release"
            />
          </label>
          <div className="xw-actions">
            <button
              disabled={busy || !albumPageUrl}
              onClick={() => void resolveBandcamp()}
            >
              Add player &amp; song names
            </button>
            {draft.content.bandcampEmbedUrl ? (
              <>
                <a
                  href={draft.content.bandcampEmbedUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Preview
                </a>
                <button onClick={() => content("bandcampEmbedUrl", "")}>
                  Remove
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.content.bandcampVisible !== false}
                    onChange={(e) =>
                      content("bandcampVisible", e.target.checked)
                    }
                  />{" "}
                  Show player
                </label>
              </>
            ) : null}
          </div>
          <details>
            <summary>Paste Bandcamp embed code instead</summary>
            <p>
              On Bandcamp choose Share/Embed, copy the player code, and paste it
              here. TapLex extracts only the official player URL.
            </p>
            <textarea
              value={bandcampCode}
              onChange={(e) => setBandcampCode(e.target.value)}
              placeholder={
                '<iframe src="https://bandcamp.com/EmbeddedPlayer/…"></iframe>'
              }
            />
            <button
              disabled={busy || !bandcampCode}
              onClick={() => void resolveBandcamp()}
            >
              Use official embed code
            </button>
          </details>
          {draft.content.bandcampEmbedUrl ? (
            <iframe
              className="bandcamp-admin-preview"
              title="Bandcamp player preview"
              src={draft.content.bandcampEmbedUrl}
            />
          ) : null}
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save album player
          </button>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "music" &&
      tab === "Tracks & Stories" ? (
        <section className="xw-panel type-editor">
          <h2>Tracks &amp; Stories</h2>
          {error ? <p role="alert">{error}</p> : null}
          {!draft.content.tracks?.length ? <div role="status"><p>{busy ? "Loading song names…" : "Add your Bandcamp album link to load the songs here."}</p><label>Bandcamp album link<input type="url" value={albumPageUrl} onChange={e => content("bandcampUrl", e.target.value)} placeholder="https://artist.bandcamp.com/album/release" /></label><button disabled={busy || !albumPageUrl} onClick={() => void resolveBandcamp()}>Import songs from album link</button><button onClick={() => setTab("Album Player")}>Add album link or player</button></div> : null}
          <p>
            Song names and links import when you add the Bandcamp player. You
            can edit each title and add its story here. Existing stories stay in place.
          </p>
          {(draft.content.tracks || []).map((track: Row, i: number) => (
            <article className="xw-panel" key={track.id}>
              <b>
                {i + 1}. {track.title || "Untitled track"}
              </b>
              <label>
                Song title
                <input
                  value={track.title || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "title", e.target.value)
                  }
                />
              </label>
              <label>
                Featured artists
                <input
                  value={track.featuredArtists || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "featuredArtists", e.target.value)
                  }
                />
              </label>
              <label>
                The story behind this song
                <textarea
                  value={track.story || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "story", e.target.value)
                  }
                />
              </label>
              <PhotoField
                label="Track artwork, optional"
                value={track.artwork || ""}
                onChange={(v) => changeRow("tracks", i, "artwork", v)}
              />
              <label>
                Individual listening link, optional
                <input
                  type="url"
                  value={track.listeningUrl || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "listeningUrl", e.target.value)
                  }
                />
              </label>
              <label>
                Music video link
                <input
                  type="url"
                  value={track.musicVideoUrl || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "musicVideoUrl", e.target.value)
                  }
                />
              </label>
              <label>
                BTS video link
                <input
                  type="url"
                  value={track.btsVideoUrl || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "btsVideoUrl", e.target.value)
                  }
                />
              </label>
              <label>
                Lyrics
                <textarea
                  value={track.lyrics || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "lyrics", e.target.value)
                  }
                />
              </label>
              <label>
                Credits
                <textarea
                  value={track.credits || ""}
                  onChange={(e) =>
                    changeRow("tracks", i, "credits", e.target.value)
                  }
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={track.enabled !== false}
                  onChange={(e) =>
                    changeRow("tracks", i, "enabled", e.target.checked)
                  }
                />{" "}
                Visible
              </label>
              <div className="xw-actions">
                <button onClick={() => moveRow("tracks", i, i - 1)}>↑</button>
                <button onClick={() => moveRow("tracks", i, i + 1)}>↓</button>
                <button
                  onClick={() =>
                    content(
                      "tracks",
                      draft.content.tracks.filter(
                        (_: Row, j: number) => j !== i,
                      ),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
          <div className="xw-actions">
            <button onClick={() => addRow("tracks", { title: "", story: "" })}>
              + Add Track
            </button>
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              Save tracklist
            </button>
          </div>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "music" &&
      tab === "Photos & BTS" ? (
        <section className="xw-panel type-editor">
          <h2>Photos &amp; Behind the Scenes</h2>
          {(draft.content.btsEntries || []).map((entry: Row, i: number) => (
            <article className="xw-panel" key={entry.id}>
              <PhotoField
                label="BTS photo"
                value={entry.image || ""}
                onChange={(v) => changeRow("btsEntries", i, "image", v)}
              />
              <label>
                Title
                <input
                  value={entry.title || ""}
                  onChange={(e) =>
                    changeRow("btsEntries", i, "title", e.target.value)
                  }
                />
              </label>
              <label>
                Caption
                <input
                  value={entry.caption || ""}
                  onChange={(e) =>
                    changeRow("btsEntries", i, "caption", e.target.value)
                  }
                />
              </label>
              <label>
                Studio-session or making-of story
                <textarea
                  value={entry.story || ""}
                  onChange={(e) =>
                    changeRow("btsEntries", i, "story", e.target.value)
                  }
                />
              </label>
              <label>
                Date
                <input
                  type="date"
                  value={entry.date || ""}
                  onChange={(e) =>
                    changeRow("btsEntries", i, "date", e.target.value)
                  }
                />
              </label>
              <label>
                Video link
                <input
                  type="url"
                  value={entry.videoUrl || ""}
                  onChange={(e) =>
                    changeRow("btsEntries", i, "videoUrl", e.target.value)
                  }
                />
              </label>
              <div className="xw-actions">
                <button onClick={() => moveRow("btsEntries", i, i - 1)}>
                  ↑
                </button>
                <button onClick={() => moveRow("btsEntries", i, i + 1)}>
                  ↓
                </button>
                <button
                  onClick={() =>
                    content(
                      "btsEntries",
                      draft.content.btsEntries.filter(
                        (_: Row, j: number) => j !== i,
                      ),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
          <div className="xw-actions">
            <button
              onClick={() =>
                addRow("btsEntries", { title: "", story: "", image: "" })
              }
            >
              + Add BTS entry
            </button>
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              Save BTS
            </button>
          </div>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "music" &&
      tab === "Videos & Links" ? (
        <section className="xw-panel type-editor">
          <h2>Videos &amp; Links</h2>
          {(draft.content.mediaLinks || []).map((entry: Row, i: number) => (
            <article className="xw-panel" key={entry.id}>
              <label>
                Category
                <select
                  value={entry.category || "bonus_content"}
                  onChange={(e) =>
                    changeRow("mediaLinks", i, "category", e.target.value)
                  }
                >
                  {[
                    ["official_music_video", "Official music video"],
                    ["album_trailer", "Album trailer"],
                    ["behind_the_scenes", "Behind the scenes"],
                    ["live_performance", "Live performance"],
                    ["full_album", "Full album"],
                    ["bonus_content", "Bonus content"],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Title
                <input
                  value={entry.title || ""}
                  onChange={(e) =>
                    changeRow("mediaLinks", i, "title", e.target.value)
                  }
                />
              </label>
              <label>
                Hosted video or content link
                <input
                  type="url"
                  value={entry.url || ""}
                  onChange={(e) =>
                    changeRow("mediaLinks", i, "url", e.target.value)
                  }
                />
              </label>
              <PhotoField
                label="Thumbnail"
                value={entry.thumbnail || ""}
                onChange={(v) => changeRow("mediaLinks", i, "thumbnail", v)}
              />
              <div className="xw-actions">
                <button onClick={() => moveRow("mediaLinks", i, i - 1)}>
                  ↑
                </button>
                <button onClick={() => moveRow("mediaLinks", i, i + 1)}>
                  ↓
                </button>
                <button
                  onClick={() =>
                    content(
                      "mediaLinks",
                      draft.content.mediaLinks.filter(
                        (_: Row, j: number) => j !== i,
                      ),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
          <div className="xw-actions">
            <button
              onClick={() =>
                addRow("mediaLinks", {
                  category: "bonus_content",
                  title: "",
                  url: "",
                })
              }
            >
              + Add video or link
            </button>
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              Save links
            </button>
          </div>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "product" &&
      tab === "Story & Making" ? (
        <section className="xw-panel type-editor">
          <h2>Product Details, Story &amp; Making</h2>
          <div className="xw-grid">
            <label>
              Brand / designer
              <input
                value={draft.content.brandName || ""}
                onChange={(e) => content("brandName", e.target.value)}
              />
            </label>
            <label>
              Collection
              <input
                value={draft.content.collection || ""}
                onChange={(e) => content("collection", e.target.value)}
              />
            </label>
            <label>
              Short introduction
              <textarea
                value={draft.content.productIntroduction || ""}
                onChange={(e) => content("productIntroduction", e.target.value)}
              />
            </label>
            <label>
              Story behind the piece
              <textarea
                value={draft.content.productStory || ""}
                onChange={(e) => content("productStory", e.target.value)}
              />
            </label>
            <label>
              Inspiration and design process
              <textarea
                value={draft.content.designProcess || ""}
                onChange={(e) => content("designProcess", e.target.value)}
              />
            </label>
          </div>
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save story
          </button>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "product" &&
      tab === "Photos & Videos" ? (
        <section className="xw-panel type-editor">
          <h2>Product Photos &amp; Making-of Content</h2>
          <PhotoField
            label="Main product photo"
            value={draft.heroImage || ""}
            onChange={(v) => field("heroImage", v)}
          />
          {(draft.content.productGallery || []).map((entry: Row, i: number) => (
            <article className="xw-panel" key={entry.id}>
              <PhotoField
                label="Product photo"
                value={entry.image || ""}
                onChange={(v) => changeRow("productGallery", i, "image", v)}
              />
              <label>
                Caption
                <input
                  value={entry.caption || ""}
                  onChange={(e) =>
                    changeRow("productGallery", i, "caption", e.target.value)
                  }
                />
              </label>
              <div className="xw-actions">
                <button onClick={() => moveRow("productGallery", i, i - 1)}>
                  ↑
                </button>
                <button onClick={() => moveRow("productGallery", i, i + 1)}>
                  ↓
                </button>
                <button
                  onClick={() =>
                    content(
                      "productGallery",
                      draft.content.productGallery.filter(
                        (_: Row, j: number) => j !== i,
                      ),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
          <button
            onClick={() => addRow("productGallery", { image: "", caption: "" })}
          >
            + Add product photo
          </button>
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save photos
          </button>
        </section>
      ) : null}
      {id &&
      data?.experience &&
      draft.experienceType === "product" &&
      tab === "Care & Links" ? (
        <section className="xw-panel type-editor">
          <h2>Care, Fit &amp; Shop</h2>
          <div className="xw-grid">
            <label>
              Materials
              <textarea
                value={draft.content.materials || ""}
                onChange={(e) => content("materials", e.target.value)}
              />
            </label>
            <label>
              Care instructions
              <textarea
                value={draft.content.careInstructions || ""}
                onChange={(e) => content("careInstructions", e.target.value)}
              />
            </label>
            <label>
              Sizing or fit
              <textarea
                value={draft.content.sizing || ""}
                onChange={(e) => content("sizing", e.target.value)}
              />
            </label>
            <label>
              External shop / purchase link
              <input
                type="url"
                value={draft.content.shopUrl || ""}
                onChange={(e) => content("shopUrl", e.target.value)}
              />
            </label>
          </div>
          <p>
            A TapLex store product is optional. Multiple tags can point to this
            same story.
          </p>
          <button
            disabled={busy}
            onClick={() => void act({ ...draft, action: "save" })}
          >
            Save care &amp; links
          </button>
        </section>
      ) : null}
      {id && data?.experience && tab === "Design & Preview" ? (
        <section className="xw-panel type-editor">
          <h2>Design &amp; Preview</h2>
          <div className="xw-grid">
            <PhotoField
              label={
                draft.experienceType === "music"
                  ? "Cover art"
                  : "Main product photo"
              }
              value={draft.heroImage || ""}
              onChange={(v) => field("heroImage", v)}
            />
            {draft.experienceType === "music" ? (
              <PhotoField
                label="Optional banner image"
                value={draft.content.bannerImage || ""}
                onChange={(v) => content("bannerImage", v)}
              />
            ) : null}
          </div>
          <p>
            This opens the actual public rendering. Empty optional sections stay
            hidden.
          </p>
          <div className="xw-actions">
            <a
              href={`/x/${draft.slug}?preview=1`}
              target="_blank"
              rel="noreferrer"
            >
              Open actual preview ↗
            </a>
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              Save design
            </button>
          </div>
        </section>
      ) : null}
      {!id && !membershipId && !creating && data ? (
        <AdminRecordSearch
          data={data}
          openExperience={open}
          openMembership={openMembership}
        />
      ) : null}
      {creating ? (
        <section className="xw-panel">
          <ol className="xw-steps">
            {(focusedCreation
              ? [
                  "Choose project type",
                  draft.experienceType === "music"
                    ? "Release details"
                    : "Product details",
                ]
              : [
                  "Choose project type",
                  "Core experience",
                  "Destination & draft",
                ]
            ).map((s, i) => (
              <li key={s} aria-current={step === i + 1 ? "step" : undefined}>
                {i + 1}. {s}
              </li>
            ))}
          </ol>
          {step === 1 ? (
            <div className="xw-types">
              {types.map(([v, l]) => (
                <button
                  key={v}
                  onClick={() => {
                    field("experienceType", v);
                    setStep(2);
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act({ ...draft, action: "save" });
              }}
            >
              <h2>{types.find((t) => t[0] === draft.experienceType)?.[1]}</h2>
              {step === 2 ? (
                focusedCreation ? (
                  focusedCreationDetails
                ) : (
                  <>
                    {details}
                    <div className="xw-grid">
                      <PhotoField
                        label="Cover image"
                        value={draft.heroImage || ""}
                        onChange={(v) => field("heroImage", v)}
                      />

                    </div>
                  </>
                )
              ) : (
                <ExperienceDestination
                  content={draft.content || {}}
                  onChange={content}
                  errors={fieldErrors}
                  destinations={destinationPages}
                  pages={data?.experiences || []}
                  type={draft.experienceType}
                />
              )}
              <div className="xw-actions">
                <button type="button" onClick={() => setStep((v) => v - 1)}>
                  Back
                </button>
                {step === 2 && focusedCreation ? (
                  <button disabled={busy} type="submit">
                    {busy
                      ? "Saving…"
                      : draft.experienceType === "music"
                        ? "Save music draft & open editor"
                        : "Save product draft & open editor"}
                  </button>
                ) : step === 2 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      if (!draft.title.trim()) {
                        setError("Add an experience name.");
                        return;
                      }
                      setError("");
                      setStep(3);
                    }}
                  >
                    Next: Save project draft
                  </button>
                ) : (
                  <button disabled={busy}>
                    {busy ? "Saving…" : "Save draft & continue"}
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      ) : null}
      {membershipId && !id && data ? (
        <section className="xw-panel">
          <button onClick={() => openMembership("")}>
            ← All experiences & memberships
          </button>
          {data.membershipConnections
            .filter((c: Row) => c.program_id === membershipId)
            .map((c: Row) => (
              <button
                key={c.experience_id}
                onClick={() => open(c.experience_id)}
              >
                Manage connected experience: {c.title}
              </button>
            ))}
          <MembershipWorkspace
            key={membershipId}
            initialProgramId={membershipId}
            embedded
            onSaved={() => setRevision((v) => v + 1)}
          />
          <h3>Connect this membership to an experience</h3>
          <label>
            Experience
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose an existing experience</option>
              {data.experiences.map((e: Row) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !target}
            onClick={() =>
              void act({
                id: target,
                action: "connect",
                kind: "membership",
                targetId: membershipId,
              })
            }
          >
            Connect & open experience
          </button>
        </section>
      ) : null}
      {!id && !membershipId && !creating && data ? (
        <>
          <section id="saved-memberships" className="xw-panel">
            <h2>Saved memberships</h2>
            <p>
              Every saved membership is here, including drafts and private
              pages. Manage the existing record without creating it again.
            </p>
            <label>
              Find membership or experience
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or client"
              />
            </label>
            <div className="xw-list">
              {data.programs
                .filter((p: Row) =>
                  (p.name + " " + p.brand_name)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((p: Row) => (
                  <article className="xw-panel" key={p.id}>
                    <small>
                      {p.status === "active"
                        ? p.visibility === "public"
                          ? "LIVE · PUBLIC"
                          : "ACTIVE · PRIVATE"
                        : p.status.toUpperCase()}
                    </small>
                    <h3>{p.name}</h3>
                    <p>{p.brand_name}</p>
                    <div className="xw-actions">
                      <button onClick={() => openMembership(p.id)}>
                        Manage membership
                      </button>
                      <a
                        href={"/m/" + p.slug + "?preview=1"}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Preview
                      </a>
                      <button
                        onClick={() =>
                          void copy("https://taplex.co/m/" + p.slug)
                        }
                      >
                        Copy page link
                      </button>
                      {p.status === "active" && p.visibility === "public" ? (
                        <a
                          href={"/m/" + p.slug}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open live page
                        </a>
                      ) : (
                        <span>
                          {p.visibility === "private"
                            ? "Private: use owner Preview. Change visibility in membership details to share publicly."
                            : "Draft: publish in membership details to share publicly."}
                        </span>
                      )}
                    </div>
                    {data.membershipConnections
                      .filter((c: Row) => c.program_id === p.id)
                      .map((c: Row) => (
                        <button
                          key={c.experience_id}
                          onClick={() => open(c.experience_id)}
                        >
                          Experience: {c.title}
                        </button>
                      ))}
                  </article>
                ))}
            </div>
            {!data.programs.length ? (
              <p>
                No memberships saved yet. Create a Membership experience above
                to begin.
              </p>
            ) : null}
          </section>
          <label>
            Find an experience
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, type, or client"
            />
          </label>
          <section className="xw-list">
            {data.experiences
              .filter((e: Row) =>
                (e.title + e.subtitle + e.experience_type)
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map((e: Row) => (
                <article className="xw-panel" key={e.id}>
                  <small>
                    {e.experience_type} ·{" "}
                    {e.status === "published" ? "LIVE" : e.status.toUpperCase()}
                  </small>
                  <h2>{e.title}</h2>
                  <p>{e.subtitle}</p>
                  <button onClick={() => open(e.id)}>Manage experience</button><button type="button" onClick={()=>{setPendingDelete(e.id);open(e.id);}}>Delete project…</button>
                </article>
              ))}
            {!data.experiences.length ? (
              <p>Create your first experience above.</p>
            ) : null}
          </section>
          <section className="xw-panel">
            <h2>Existing tools & records</h2>
            <p>
              Existing events and memberships remain available. Connect them to
              an experience without recreating them.
            </p>
            <div className="xw-actions">
              <a href="/admin/event-nfc">Events & NFC inventory</a>
              <a href="/admin/memberships">Memberships & members</a>
            </div>
          </section>
        </>
      ) : null}
      {id && data?.experience ? (
        <>
          <section className="xw-summary">
            <div>
              <small>
                {data.experience.status === "published"
                  ? "LIVE"
                  : data.experience.status.toUpperCase()}
              </small>
              <h2>{data.experience.title}</h2>
              <p>{data.experience.subtitle}</p>
              {events.map((e: Row) => (
                <p key={e.id}>
                  Event code: <b>{e.event_code}</b>{" "}
                  <button
                    onClick={() => {
                      setEventCode(e.event_code);
                      setTab("NFC");
                    }}
                  >
                    Set up NFC tags
                  </button>{" "}
                  <button onClick={() => void copy(e.event_code)}>
                    Copy code
                  </button>
                </p>
              ))}
            </div>
            <div className="xw-actions">
              <a
                href={"/x/" + draft.slug + "?preview=1"}
                target="_blank"
                rel="noreferrer"
              >
                Preview
              </a>
              <a href={"/x/" + draft.slug} target="_blank" rel="noreferrer">
                Open live
              </a>
              <button
                onClick={() => void copy("https://taplex.co/x/" + draft.slug)}
              >
                Copy link
              </button>
              <button disabled={busy} onClick={() => setTab("Review")}>
                Review & publish
              </button>
            </div>
          </section>
          <div className="xw-actions"><button type="button" onClick={()=>setTab("Resolver destination")}>Change resolver destination</button><button type="button" onClick={()=>setTab("Page links")}>Add / change page links</button></div><InviteExperienceClient id={id}/>
          <nav className="xw-tabs" aria-label="Experience setup">
            {activeJourney
              .map((name, index) => [
                name,
                `${index + 1}. ${name === "Overview" ? (draft.experienceType === "music" ? "Release Overview" : draft.experienceType === "product" ? "Product Details" : "Core experience") : name === "NFC" ? "Publish & NFC" : name}`,
              ])
              .map(([t, label]) => (
                <button
                  key={t}
                  aria-current={tab === t ? "page" : undefined}
                  onClick={() => setTab(t)}
                >
                  {label}
                </button>
              ))}
          </nav>
          <nav className="xw-tabs" aria-label="Connected features and settings">
            {(draft.experienceType === "music" ||
            draft.experienceType === "product"
              ? ["Resolver destination", "Page links", "Layout", "Contacts", "Analytics", "Settings"]
              : ["Resolver destination", "Page links", "Layout", "Connections", "Contacts", "Media", "Analytics", "Settings"]
            ).map((t) => (
              <button
                key={t}
                aria-current={tab === t ? "page" : undefined}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="xw-actions">
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              {busy ? "Saving…" : "Save changes"}
            </button>
            <span>
              Changes stay here when switching tabs. Save before leaving.
            </span>
          </div>
          {tab === "Review" ? (
            <section className="xw-panel">
              <h2>Review & publish</h2>
              <p>
                <b>{draft.title}</b> · {draft.experienceType}
              </p>
              <p>
                Client: {draft.subtitle || "My business"} · Status:{" "}
                {data.experience.status}
              </p>
              <p>
                Public link:{" "}
                <a href={"/x/" + draft.slug}>
                  {"https://taplex.co/x/" + draft.slug}
                </a>
              </p>
              <p>
                Event codes:{" "}
                {events.map((e: Row) => e.event_code).join(", ") ||
                  "Not assigned"}
              </p>
              <p>
                Memberships:{" "}
                {programs.map((p: Row) => p.name).join(", ") ||
                  "None connected"}
              </p>
              <p>
                Connected stores:{" "}
                {connected("profile_id")
                  .map(
                    (c) =>
                      data.stores.find((s: Row) => s.id === c.profile_id)
                        ?.display_name,
                  )
                  .filter(Boolean)
                  .join(", ") || "None"}
              </p>
              <p>
                Products:{" "}
                {connected("product_id")
                  .map(
                    (c) =>
                      data.products.find((p: Row) => p.id === c.product_id)
                        ?.name,
                  )
                  .filter(Boolean)
                  .join(", ") || "None"}
              </p>
              {data.review?.invalidProducts?.length ? (
                <section className="xw-publish-fix" aria-label="Products blocking publication">
                  <h3>Product connection needs attention</h3>
                  <p>
                    Products are created and edited under <b>Admin dashboard → Products</b>
                    {" "}or in the client profile under <b>Store &amp; Payments</b>. This project can
                    only sell products owned by <b>{draft.subtitle || data.ownerEmail}</b>.
                  </p>
                  {data.review.invalidProducts.map((product: Row) => (
                    <article key={product.connection_id}>
                      <b>{product.name}</b>
                      <span>
                        Current store: {product.store_name || "No client store"}
                        {product.store_owner ? ` (${product.store_owner})` : ""}
                      </span>
                    </article>
                  ))}
                  {data.isTaplexOwnerProject && data.review.invalidProducts.every((product: Row) => !product.store_owner) ? (
                    <button
                      disabled={busy}
                      onClick={() => void act({ action: "connect_my_store_products" })}
                    >
                      Connect to my store
                    </button>
                  ) : null}
                  <button
                    disabled={busy}
                    onClick={() => void act({ action: "disconnect_invalid_products" })}
                  >
                    Disconnect {data.review.invalidProducts.length === 1 ? "this product" : "these products"}
                  </button>
                  <p>This removes only the wrong connection. It does not delete the product.</p>
                  {!data.isTaplexOwnerProject ? (
                    <p>For another client, use Store / Products to create the product directly in that client’s store.</p>
                  ) : null}
                </section>
              ) : null}
              <p>
                Music & experiences:{" "}
                {connected("linked_experience_id")
                  .map(
                    (c) =>
                      data.experiences.find(
                        (e: Row) => e.id === c.linked_experience_id,
                      )?.title,
                  )
                  .filter(Boolean)
                  .join(", ") || "None"}
              </p>
              <p>
                NFC tags assigned:{" "}
                {tagRows.length + connected("unit_id").length}
              </p>
              {tagRows.map((t: Row) => (
                <p key={t.id}>
                  <button
                    onClick={() =>
                      void copy(
                        "https://taplex.co/e/" + t.event_code + "/" + t.tag_id,
                      )
                    }
                  >
                    Copy resolver: {t.event_code}/{t.tag_id}
                  </button>
                </p>
              ))}
              <p>{draft.description || "No description added (optional)."}</p>
              <p>
                Destination:{" "}
                {draft.content.destinationMode === "page"
                  ? "This TapLex experience page"
                  : draft.content.destinationUrl ||
                    draft.content.primaryCtaUrl ||
                    "This TapLex experience page"}
              </p>
              <p>
                {connections.length} connected items · {sections.length} content
                sections
              </p>
              <p>
                Schedules:{" "}
                {
                  (draft.content.projectSchedules || []).filter(
                    (s: Row) => s.enabled,
                  ).length
                }{" "}
                enabled · Delivery: {draft.content.deliveryMode || "none"}
              </p>
              {(draft.content.projectSchedules || []).map((s: Row) => (
                <p key={s.id}>
                  {s.name}: {s.startAt} → {s.endAt} · {s.destination}
                </p>
              ))}
              {data.review?.stripe.map((s: Row) => (
                <p key={s.name}>
                  Stripe — {s.name}:{" "}
                  {s.paid
                    ? s.ready
                      ? "Seller ready; checkout configured automatically"
                      : "Payout setup required"
                    : "No paid tiers"}
                </p>
              ))}
              {data.review?.warnings?.map((warning: string) => (
                <p key={warning}>{warning}</p>
              ))}
              {data.review?.errors.length ? (
                <div role="alert">
                  <h3>Before publishing</h3>
                  <ul>
                    {data.review.errors.map((e: string) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {["qr", "both"].includes(draft.content.deliveryMode) ? (
                <ProjectQr
                  url={"https://taplex.co/x/" + draft.slug}
                  label="Project QR"
                />
              ) : null}
              {tagRows.map((t: Row) => (
                <ProjectQr
                  key={t.id}
                  url={"https://taplex.co/e/" + t.event_code + "/" + t.tag_id}
                  label={"Tag " + t.tag_id}
                />
              ))}
              <div className="xw-actions">
                <button
                  disabled={busy || !!data.review?.errors.length}
                  onClick={() =>
                    void act({ ...draft, action: "save", status: "published" })
                  }
                >
                  Publish experience
                </button>
                <button
                  disabled={busy}
                  onClick={() => void act({ ...draft, action: "save" })}
                >
                  Save changes
                </button>
                <a
                  href={"/x/" + draft.slug + "?preview=1"}
                  target="_blank"
                  rel="noreferrer"
                >
                  Preview
                </a>
                <button onClick={() => setTab("NFC")}>Assign NFC tags</button>
              </div>
            </section>
          ) : null}
          {(tab === "Overview" &&
            !["music", "product"].includes(draft.experienceType)) ||
          tab === "Settings" ? (
            <section className="xw-panel">
              <h2>{tab === "Overview" ? "Experience details" : "Settings"}</h2>
              {details}
              <div className="xw-actions">
                <button
                  disabled={busy}
                  onClick={() => void act({ ...draft, action: "save" })}
                >
                  Save changes
                </button>
                {tab === "Settings" ? (
                  <>
                    <button
                      disabled={busy}
                      onClick={() => void act({ action: "duplicate" })}
                    >
                      Duplicate as draft
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act({ action: "status", status: "draft" })
                      }
                    >
                      Unpublish to draft
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act({ action: "status", status: "archived" })
                      }
                    >
                      Archive
                    </button>
                    <button
                      disabled={busy || data.experience.status !== "archived"}
                      onClick={() =>
                        void act({ action: "status", status: "draft" })
                      }
                    >
                      Restore as draft
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        setDeleteOpen(true);
                        setConfirmation("");
                      }}
                    >
                      Delete…
                    </button>
                  </>
                ) : (
                  <button onClick={() => setTab("Connections")}>
                    Connect features →
                  </button>
                )}
              </div>
            </section>
          ) : null}
          {tab === "Resolver destination" ? <section className="xw-panel"><h2>Change resolver destination</h2><p>Choose what opens when someone taps a tag or scans a QR linked to this experience.</p><label>Permanent experience / QR link<input readOnly value={"https://taplex.co/x/"+draft.slug}/></label><ExperienceDestination content={draft.content || {}} onChange={content} errors={fieldErrors} pages={data?.experiences || []} destinations={destinationPages} slug={draft.slug} type={draft.experienceType} showLinks={false} routingOpen/><button disabled={busy} onClick={()=>void act({...draft,action:"save"})}>{busy?"Saving…":"Save resolver destination"}</button>{connected("unit_id").length?<><h3>Individual tag destinations</h3>{connected("unit_id").map((c:Row)=><p key={c.id}><a href={"/admin/nfc/security/"+c.unit_id}>Open tag destination settings ↗</a></p>)}</>:null}</section> : null}
          {tab === "Page links" ? <section className="xw-panel"><ExperienceDestination content={draft.content || {}} onChange={content} errors={fieldErrors} pages={data?.experiences || []} slug={draft.slug} type={draft.experienceType} showRouting={false}/><button disabled={busy} onClick={()=>void act({...draft,action:"save"})}>{busy?"Saving…":"Save link changes"}</button></section> : null}
          {tab === "Layout" ? <section className="xw-panel"><h2>Page layout</h2><ExperienceLayoutEditor content={draft.content || {}} type={draft.experienceType} onChange={content}/></section> : null}
          {tab === "Contacts" ? <section className="xw-panel"><h2>Client contacts</h2><ExperienceContactSettings content={draft.content || {}} onChange={content}/><p>Save changes to update the public form.</p><ExperienceContactInbox id={id}/></section> : null}
          {tab === "Content" ? (
            <section className="xw-panel">
              <h2>Content & media</h2>
              <div className="xw-grid">
                <PhotoField
                  label="Cover image"
                  value={draft.heroImage || ""}
                  onChange={(v) => field("heroImage", v)}
                />
                <PhotoField
                  label="Logo"
                  value={draft.logo || ""}
                  onChange={(v) => field("logo", v)}
                />
                <PhotoField
                  label="Gallery photos"
                  value=""
                  onChange={() => {}}
                  multiple
                  onGallery={(url) =>
                    setDraft((d) => ({
                      ...d,
                      content: {
                        ...d.content,
                        sections: [
                          ...(d.content.sections || []),
                          {
                            id: crypto.randomUUID(),
                            type: "gallery",
                            title: "",
                            body: "",
                            url,
                            enabled: true,
                          },
                        ],
                      },
                    }))
                  }
                />
              </div>
              <p>
                Drag to reorder, or use the up and down buttons on your phone.
              </p>
              <label>
                Add section
                <select
                  value=""
                  onChange={(e) =>
                    content("sections", [
                      ...sections,
                      {
                        id: crypto.randomUUID(),
                        type: e.target.value,
                        title: "",
                        body: "",
                        url: "",
                        enabled: true,
                      },
                    ])
                  }
                >
                  <option value="">Choose section</option>
                  {sectionTypes.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {sections.map((s, i) => (
                <article
                  className="xw-panel"
                  key={s.id}
                  draggable
                  onDragStart={(e) =>
                    e.dataTransfer.setData("text/plain", String(i))
                  }
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    move(Number(e.dataTransfer.getData("text/plain")), i);
                  }}
                >
                  <b>
                    {i + 1}. {s.type}
                  </b>
                  <label>
                    Title
                    <input
                      value={s.title}
                      onChange={(e) =>
                        sectionChange(i, "title", e.target.value)
                      }
                    />
                  </label>
                  <label>
                    Details
                    <textarea
                      value={s.body}
                      onChange={(e) => sectionChange(i, "body", e.target.value)}
                    />
                  </label>
                  {["gallery", "performer", "vendor", "hero"].includes(
                    s.type,
                  ) ? (
                    <PhotoField
                      label="Image"
                      value={s.url}
                      onChange={(v) => sectionChange(i, "url", v)}
                    />
                  ) : (
                    <label>
                      Link or media source (optional)
                      {["track", "player", "video"].includes(s.type) ? (
                        <ProjectMediaUpload
                          onUploaded={(url) => sectionChange(i, "url", url)}
                        />
                      ) : null}
                      <input
                        id={"experience-section-" + i}
                        aria-invalid={!!fieldErrors["section-" + i]}
                        placeholder="https://example.com"
                        value={s.url}
                        onChange={(e) =>
                          sectionChange(i, "url", e.target.value)
                        }
                      />
                      {fieldErrors["section-" + i] ? (
                        <small className="event-admin-error">
                          {fieldErrors["section-" + i]}
                        </small>
                      ) : null}
                    </label>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={s.enabled !== false}
                      onChange={(e) =>
                        sectionChange(i, "enabled", e.target.checked)
                      }
                    />{" "}
                    Visible
                  </label>
                  <div className="xw-actions">
                    <button
                      onClick={() => move(i, i - 1)}
                      aria-label="Move section up"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => move(i, i + 1)}
                      aria-label="Move section down"
                    >
                      ↓
                    </button>
                    <button
                      onClick={() =>
                        content(
                          "sections",
                          sections.filter((_, j) => j !== i),
                        )
                      }
                    >
                      Remove section
                    </button>
                  </div>
                </article>
              ))}
              <button
                disabled={busy}
                onClick={() => void act({ ...draft, action: "save" })}
              >
                Save content
              </button>
            </section>
          ) : null}
          {tab === "Media" ? (
            <section className="xw-panel">
              <h2>Images</h2>
              <div className="xw-grid">
                <PhotoField
                  label="Cover image"
                  value={draft.heroImage || ""}
                  onChange={(v) => field("heroImage", v)}
                />
                <PhotoField
                  label="Logo"
                  value={draft.logo || ""}
                  onChange={(v) => field("logo", v)}
                />
                <PhotoField
                  label="Gallery"
                  value=""
                  onChange={() => {}}
                  multiple
                  onGallery={(url) =>
                    setDraft((d) => ({
                      ...d,
                      content: {
                        ...d.content,
                        sections: [
                          ...(d.content.sections || []),
                          {
                            id: crypto.randomUUID(),
                            type: "gallery",
                            title: "",
                            body: "",
                            url,
                            enabled: true,
                          },
                        ],
                      },
                    }))
                  }
                />
              </div>
              <p>
                {sections.filter((s) => s.type === "gallery").length} gallery
                images. Captions and order are in Content.
              </p>
              <button
                disabled={busy}
                onClick={() => void act({ ...draft, action: "save" })}
              >
                Save media
              </button>
            </section>
          ) : null}
          {tab === "Membership / Access" ? (
            <section>
              <div className="xw-panel">
                <h2>Does this project include Membership or Access Levels?</h2>
                <button onClick={() => setTab("Store / Products")}>
                  No / continue
                </button>
                {!programs.length ? (
                  <button
                    disabled={busy}
                    onClick={() => void act({ action: "create_membership" })}
                  >
                    Create membership from these details
                  </button>
                ) : null}
                <label>
                  Connect a saved membership
                  <select
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">Choose membership</option>
                    {data.programs
                      .filter(
                        (p: Row) => !programs.some((x: Row) => x.id === p.id),
                      )
                      .map((p: Row) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.status} · {p.visibility}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  disabled={busy || !target}
                  onClick={() =>
                    void act({
                      action: "connect",
                      kind: "membership",
                      targetId: target,
                    })
                  }
                >
                  Connect membership here
                </button>
              </div>
              {programs.map((p: Row) => (
                <section key={p.id}>
                  <ProjectResource
                    kind="membership"
                    record={p}
                    busy={busy}
                    act={act}
                  />
                  <MembershipWorkspace
                    initialProgramId={p.id}
                    embedded
                    onSaved={() => setRevision((v) => v + 1)}
                  />
                </section>
              ))}
            </section>
          ) : null}
          {tab === "Events" ? (
            <section className="xw-panel">
              <h2>Is this Experience connected to an Event?</h2>
              <p>
                Create an event here or connect an existing one. This step is
                optional.
              </p>
              <button onClick={() => setTab("Membership / Access")}>
                No / continue
              </button>
              {events.map((e: Row) => (
                <article key={e.id}>
                  <ProjectResource
                    kind="event"
                    record={e}
                    busy={busy}
                    act={act}
                  />
                  <p>
                    {e.event_code} · {e.status}
                  </p>
                  <div className="xw-actions">
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act({
                          action: "event_status",
                          eventId: e.id,
                          status: e.status === "active" ? "draft" : "active",
                        })
                      }
                    >
                      {e.status === "active"
                        ? "Set event to draft"
                        : "Activate event"}
                    </button>
                    <button
                      onClick={() => {
                        setEventCode(e.event_code);
                        setTab("NFC");
                      }}
                    >
                      Set up tags
                    </button>
                  </div>
                </article>
              ))}
              {!events.length ? (
                <form onSubmit={(e) => submit(e, "create_event")}>
                  <label>
                    Event code, optional
                    <input
                      name="eventCode"
                      placeholder="Generated automatically"
                    />
                  </label>
                  <button disabled={busy}>
                    Create event from these details
                  </button>
                </form>
              ) : null}
              <button
                onClick={() => {
                  setKind("event");
                  setTab("Connections");
                }}
              >
                Connect existing event
              </button>
              <p>
                Connect a membership under Membership / Access, then choose its
                tiers and events in the same workspace.
              </p>
            </section>
          ) : null}
          {tab === "Store / Products" ? (
            <section className="xw-panel">
              <h2>Store &amp; Products</h2>
              <p>Connect this experience to the owner’s store, then choose or create the products sold with it.</p>
              {!ownerStores.length ? (
                <button
                  disabled={busy}
                  onClick={() => void act({ action: "create_store" })}
                >
                  Create &amp; connect {data.isTaplexOwnerProject ? "my" : "this client’s"} store
                </button>
              ) : (
                ownerStores.map((s: Row) => {
                  const isConnected=connected("profile_id").some((c)=>c.profile_id===s.id);
                  return <article key={s.id}>
                    <h3>{s.display_name} store</h3>
                    <p>{isConnected ? "Connected to this experience" : "Not connected yet"} · Payouts: {s.stripe_payouts_status}</p>
                    <div className="xw-actions">
                      {!isConnected ? <button disabled={busy} onClick={()=>void act({action:"connect",kind:"store",targetId:s.id})}>Connect this store</button> : null}
                      <a href={"/p/" + s.handle + "#store"} target="_blank" rel="noreferrer">Open store</a>
                    </div>
                  </article>;
                })
              )}
              {data.review?.invalidProducts?.length && data.isTaplexOwnerProject ? <section className="xw-publish-fix">
                <h3>Finish connecting your product</h3>
                <p>{data.review.invalidProducts.map((p:Row)=>p.name).join(", ")} is connected to this experience but not yet assigned to your store.</p>
                <button disabled={busy} onClick={()=>void act({action:"connect_my_store_products"})}>Connect product to my store</button>
              </section> : null}
              {connected("product_id").map((c) => {
                const p = data.products.find((p: Row) => p.id === c.product_id);
                return p ? (
                  <ProjectResource
                    key={c.id}
                    kind="product"
                    record={p}
                    busy={busy}
                    act={act}
                  />
                ) : null;
              })}
              <form onSubmit={(e) => submit(e, "create_product")}>
                <h3>Create a product for this store</h3>
                <label>
                  Product name
                  <input name="name" defaultValue={draft.title} required />
                </label>
                <label>
                  Price (USD)
                  <input
                    name="price"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                  />
                </label>
                <button disabled={busy}>Create & connect product</button>
              </form>
              <div className="xw-actions">
                <button
                  onClick={() => {
                    setKind("product");
                    setTab("Connections");
                  }}
                >
                  Connect existing product
                </button>
              </div>
            </section>
          ) : null}
          {tab === "Booking" ? (
            <section className="xw-panel">
              <h2>Booking</h2>
              <h3>Connected reservations</h3>
              {data.bookings?.length ? (
                data.bookings.map((b: Row) => (
                  <p key={b.id}>
                    {b.reservation_number} · {b.name} · {b.start_at} ·{" "}
                    {b.status}
                  </p>
                ))
              ) : (
                <p>No reservations for this project yet.</p>
              )}
              {connected("asset_id").map((c) => {
                const a = data.assets.find((a: Row) => a.id === c.asset_id);
                return a ? (
                  <ProjectResource
                    key={c.id}
                    kind="booking"
                    record={a}
                    busy={busy}
                    act={act}
                  />
                ) : null;
              })}
              <form onSubmit={(e) => submit(e, "create_booking")}>
                <label>
                  Hourly rate (USD)
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    name="hourlyRate"
                    required
                  />
                </label>
                <label>
                  Location
                  <input name="location" />
                </label>
                <label>
                  Timezone
                  <input name="timezone" defaultValue="America/Los_Angeles" />
                </label>
                <p>Initial availability is Monday through Friday.</p>
                <label>
                  Opens
                  <input
                    type="time"
                    name="startTime"
                    defaultValue="09:00"
                    required
                  />
                </label>
                <label>
                  Closes
                  <input
                    type="time"
                    name="endTime"
                    defaultValue="17:00"
                    required
                  />
                </label>
                <button disabled={busy}>Create & connect booking</button>
              </form>
              <button
                onClick={() => {
                  setKind("booking");
                  setTab("Connections");
                }}
              >
                Connect existing booking
              </button>
            </section>
          ) : null}
          {tab === "Connections" ? (
            <section className="xw-panel">
              <h2>Connect features</h2>
              <div className="xw-actions">
                <button onClick={() => setTab("Membership / Access")}>
                  + Create Membership
                </button>
                <button onClick={() => setTab("Events")}>+ Create Event</button>
                <button onClick={() => setTab("Store / Products")}>
                  + Create Product
                </button>
                <button onClick={() => setTab("Booking")}>
                  + Create Booking
                </button>
              </div>
              <button type="button" onClick={() => setTab("Contacts")}>Manage client signup form & contacts</button>
              <p>Choose existing records. Their content stays in one place.</p>
              <label>
                Feature
                <select
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setTarget("");
                  }}
                >
                  {[
                    "event",
                    "membership",
                    "product",
                    "booking",
                    "store",
                    "experience",
                  ].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Find item
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name"
                />
              </label>
              <label>
                Item
                <select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">Choose existing item</option>
                  {options
                    .filter((o) =>
                      String(
                        o.title || o.name || o.event_name || o.display_name,
                      )
                        .toLowerCase()
                        .includes(query.toLowerCase()),
                    )
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title || o.name || o.event_name || o.display_name}
                      </option>
                    ))}
                </select>
              </label>
              <button
                disabled={busy || !target}
                onClick={() =>
                  void act({ action: "connect", kind, targetId: target })
                }
              >
                Connect
              </button>
              <h3>Connected items</h3>
              {connections.map((c) => {
                const entries = [
                  ["event_id", "events"],
                  ["program_id", "programs"],
                  ["product_id", "products"],
                  ["asset_id", "assets"],
                  ["profile_id", "stores"],
                  ["linked_experience_id", "experiences"],
                  ["tag_id", "tags"],
                  ["unit_id", "units"],
                ];
                const entry = entries.find(([col]) => c[col]);
                const r = entry
                  ? data[entry[1]].find((r: Row) => r.id === c[entry[0]])
                  : null;
                return (
                  <div className="xw-connection" key={c.id}>
                    <span>
                      {r?.title ||
                        r?.name ||
                        r?.event_name ||
                        r?.display_name ||
                        r?.tag_id ||
                        r?.serial_number ||
                        "Connected item"}
                    </span>
                    {entry ? (
                      <button
                        onClick={() =>
                          setTab(
                            (
                              {
                                event_id: "Events",
                                program_id: "Membership / Access",
                                product_id: "Store / Products",
                                asset_id: "Booking",
                                profile_id: "Store / Products",
                                linked_experience_id: "Overview",
                                tag_id: "NFC",
                                unit_id: "NFC",
                              } as Row
                            )[entry[0]],
                          )
                        }
                      >
                        Manage
                      </button>
                    ) : null}
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act({ action: "disconnect", connectionId: c.id })
                      }
                    >
                      Disconnect
                    </button>
                  </div>
                );
              })}
            </section>
          ) : null}
          <section hidden={tab !== "NFC"} className="xw-panel">
            <h2>Will this project use NFC or QR?</h2>
            <label>
              Delivery
              <select
                value={draft.content.deliveryMode || "none"}
                onChange={(e) => content("deliveryMode", e.target.value)}
              >
                <option value="none">None</option>
                <option value="qr">QR only</option>
                <option value="nfc">NFC only</option>
                <option value="both">NFC + QR</option>
              </select>
            </label>
            {["qr", "both"].includes(draft.content.deliveryMode) ? (
              <ProjectQr
                url={"https://taplex.co/x/" + draft.slug}
                label="Project QR"
              />
            ) : null}
            <div className="xw-actions">
              <button onClick={() => setTab("Review")}>
                Not now: Review & publish
              </button>
            </div>
            <ExperienceDestination
              content={draft.content || {}}
              onChange={content}
              errors={fieldErrors}
              destinations={destinationPages}
              pages={data.experiences}
              slug={draft.slug}
              type={draft.experienceType}
            />
            <button
              disabled={busy}
              onClick={() => void act({ ...draft, action: "save" })}
            >
              Save destination & links
            </button>
            <label>
              Public link
              <input readOnly value={"https://taplex.co/x/" + draft.slug} />
            </label>
            <button
              onClick={() => void copy("https://taplex.co/x/" + draft.slug)}
            >
              Copy public link
            </button>
            <div hidden={!["nfc", "both"].includes(draft.content.deliveryMode)}>
              <p>
                Program the permanent resolver once. Change its destination here
                later.
              </p>
              <h3>Create bands for this experience</h3>
              <p>No event needed. Choose an experience batch below; its tags open this page.</p>
              <NfcInventoryManager key={id} experienceId={id} onCreated={() => setRevision((v) => v + 1)} />
              <details open={draft.experienceType === "event" || undefined}><summary>Event bands & existing event tags</summary>
              <div className="xw-panel">
                <h3>Choose an event (optional)</h3>
                <label>
                  Find event by name or code
                  <input
                    value={eventSearch}
                    onChange={(e) => setEventSearch(e.target.value)}
                    placeholder="Search events"
                  />
                </label>
                <label>
                  Event
                  <select
                    value={eventCode}
                    onChange={(e) => setEventCode(e.target.value)}
                  >
                    <option value="">
                      Choose event (optional for inventory batches)
                    </option>
                    {data.events
                      .filter(
                        (e: Row) =>
                          (e.event_code + " " + e.event_name)
                            .toLowerCase()
                            .includes(eventSearch.toLowerCase()) ||
                          e.event_code === eventCode,
                      )
                      .map((e: Row) => (
                        <option key={e.id} value={e.event_code}>
                          {e.event_code} · {e.event_name}
                        </option>
                      ))}
                  </select>
                </label>
                {eventCode ? (
                  <div className="xw-actions">
                    <b>Selected code: {eventCode}</b>
                    <button onClick={() => void copy(eventCode)}>
                      Copy event code
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act({
                          action: "connect",
                          kind: "event",
                          targetId: data.events.find(
                            (e: Row) => e.event_code === eventCode,
                          )?.id,
                        })
                      }
                    >
                      Connect this event
                    </button>
                    <a
                      href={"/events/" + eventCode}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open event
                    </a>
                  </div>
                ) : null}
                {!events.length ? (
                  <form onSubmit={(e) => submit(e, "create_event")}>
                    <label>
                      New event code (optional)
                      <input
                        name="eventCode"
                        placeholder="Example: RELEASE26, or generate automatically"
                        maxLength={24}
                      />
                    </label>
                    <p>Uses this experience’s saved name, client and dates.</p>
                    <button disabled={busy}>
                      Create event & select its code
                    </button>
                  </form>
                ) : null}
              </div>
              <h3>Add an event tag</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act({
                    action: "save_tag",
                    eventCode,
                    tagId,
                    destinationUrl: destination,
                  });
                }}
              >
                <label>
                  Selected event code
                  <select
                    required
                    value={eventCode}
                    onChange={(e) => setEventCode(e.target.value)}
                  >
                    <option value="">Choose existing event code</option>
                    {data.events.map((e: Row) => (
                      <option key={e.id} value={e.event_code}>
                        {e.event_code} · {e.event_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tag ID, new or existing
                  <input
                    required
                    value={tagId}
                    list="experience-tags"
                    onChange={(e) => setTagId(e.target.value)}
                    placeholder="A001"
                  />
                </label>
                <datalist id="experience-tags">
                  {data.tags
                    .filter((t: Row) => t.event_code === eventCode)
                    .map((t: Row) => (
                      <option key={t.id} value={t.tag_id} />
                    ))}
                </datalist>
                <label>
                  Tag destination (optional override)
                  <input
                    inputMode="url"
                    autoCapitalize="none"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder={"/x/" + draft.slug}
                  />
                </label>
                <p>
                  Leave the destination blank to follow this experience. Change
                  its website later using the destination control above.
                </p>
                <button disabled={busy}>Save tag & destination</button>
              </form>
              {tagRows.map((t: Row) => (
                <article key={t.id}>
                  <h3>
                    {t.tag_id} · {t.status}
                  </h3>
                  <p>
                    {t.tap_count} taps · {t.destination_url || "Event default"}
                  </p>
                  <input
                    readOnly
                    aria-label="Permanent resolver URL"
                    value={
                      "https://taplex.co/e/" + t.event_code + "/" + t.tag_id
                    }
                  />
                  <div className="xw-actions">
                    <button
                      onClick={() =>
                        void copy(
                          "https://taplex.co/e/" +
                            t.event_code +
                            "/" +
                            t.tag_id,
                        )
                      }
                    >
                      Copy resolver URL
                    </button>
                    <button
                      onClick={() => {
                        setEventCode(t.event_code);
                        setTagId(t.tag_id);
                        setDestination(t.destination_url || "");
                      }}
                    >
                      Edit destination
                    </button>
                    <button disabled={busy || t.status === "retired"} onClick={async () => {
                      if (!window.confirm(`Remove ${t.tag_id}? Its band will stop opening this experience. Tap history is kept.`)) return;
                      setBusy(true); setError("");
                      try { const r = await fetch("/api/admin/event-nfc", {method:"DELETE", headers:{"Content-Type":"application/json"}, body:JSON.stringify({eventCode:t.event_code,tagId:t.tag_id,confirmation:t.tag_id})}); const result = await r.json() as Row; if(!r.ok)throw new Error(result.error); setRevision(v=>v+1);setMessage("Tag removed. Its permanent URL is disabled and history is preserved."); } catch(e){setError(e instanceof Error?e.message:"Removal failed.")} finally{setBusy(false)}
                    }}>Remove tag</button>
                    <a
                      href={"/e/" + t.event_code + "/" + t.tag_id + "/preview"}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Preview tap
                    </a>
                  </div>
                </article>
              ))}
              <a href={"/admin/event-nfc" + (eventCode ? "?event=" + encodeURIComponent(eventCode) : "")}>Manage or remove events and tags</a>
              </details>
              {connected("unit_id").map((c) => {
                const u = data.units.find((u: Row) => u.id === c.unit_id);
                return u ? (
                  <article key={u.id}>
                    <h3>
                      {u.serial_number} · {u.status}
                    </h3>
                    <p>{u.tap_count} taps</p>
                    {u.resolver_token ? (
                      <>
                        <input
                          readOnly
                          aria-label="Inventory resolver URL"
                          value={"https://taplex.co/t/" + u.resolver_token}
                        />
                        <button
                          onClick={() =>
                            void copy("https://taplex.co/t/" + u.resolver_token)
                          }
                        >
                          Copy inventory resolver
                        </button>
                      </>
                    ) : (
                      <p>Legacy tag: keep the existing programmed URL.</p>
                    )}
                  </article>
                ) : null;
              })}
              <form onSubmit={(e) => submit(e, "assign_unit")}>
                <h3>Assign existing inventory tag</h3>
                <label>
                  Claimed NFC product
                  <select name="unitId" required>
                    <option value="">Choose inventory tag</option>
                    {data.units
                      .filter((u: Row) => u.owner_user_id)
                      .map((u: Row) => (
                        <option key={u.id} value={u.id}>
                          {u.serial_number} · {u.status}
                        </option>
                      ))}
                  </select>
                </label>
                <button disabled={busy}>Connect inventory tag</button>
              </form>
            </div>
          </section>
          {tab === "Scheduling" ? (
            <ProjectSchedules
              schedules={draft.content.projectSchedules || []}
              onChange={(v) => content("projectSchedules", v)}
            />
          ) : null}
          {tab === "Analytics" ? (
            <section className="xw-panel">
              <h2>Connected tap analytics</h2>
              <div className="xw-stats">
                <article>
                  <b>
                    {tagRows.reduce(
                      (s: number, t: Row) => s + Number(t.tap_count || 0),
                      0,
                    )}
                  </b>
                  <p>Event tag taps</p>
                </article>
                <article>
                  <b>
                    {connected("unit_id").reduce(
                      (s, c) =>
                        s +
                        Number(
                          data.units.find((u: Row) => u.id === c.unit_id)
                            ?.tap_count || 0,
                        ),
                      0,
                    )}
                  </b>
                  <p>Inventory tag taps</p>
                </article>
                <article>
                  <b>{tagRows.length + connected("unit_id").length}</b>
                  <p>Connected tags</p>
                </article>
              </div>
              <p>Counts come from the existing tag tracking records.</p>
            </section>
          ) : null}
        </>
      ) : null}
      {deleteOpen && id && data?.experience ? (
        <dialog ref={deleteDialog} onCancel={()=>setDeleteOpen(false)}
          className="xw-panel xw-delete-dialog"
          aria-label="Confirm deletion"
        >
          <h2>Delete {data.experience.title}?</h2>{error?<p role="alert" className="event-admin-error">{error}</p>:null}
          <p>
            Delete only this project after reviewing its connections. This cannot be undone. Archive is available if you want to keep it recoverable. Connected tags, stores and other resources are never deleted.
          </p>
          {data.review?.dependencies.length?<p role="status">This project is still connected. Review these items before deleting it:</p>:<p>No blocking connections found.</p>}
          <ul>
            {data.review?.dependencies.map((d: string) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          <label>
            Type the exact project name
            <input autoFocus
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
            />
          </label>
          <div className="xw-actions">
            <button onClick={() => setDeleteOpen(false)}>Cancel</button><button type="button" onClick={()=>{setDeleteOpen(false);setTab("Connections");}}>Review connections</button>
            <button
              disabled={busy}
              onClick={async () => {
                if (await act({ action: "status", status: "archived" }))
                  setDeleteOpen(false);
              }}
            >
              Archive instead
            </button>
            <button
              disabled={
                busy ||
                confirmation !== data.experience.title ||
                !!data.review?.dependencies.length
              }
              onClick={() => void act({ action: "delete", confirmation })}
            >
              Delete permanently
            </button>
          </div>
        </dialog>
      ) : null}
      {id && data?.experience ? (
        <footer className="xw-actions">
          <button
            disabled={busy}
            onClick={async () => {
              const result = await act({ ...draft, action: "save" });
              if (result)
                setTab(
                  activeJourney[
                    Math.min(
                      activeJourney.indexOf(tab) + 1,
                      activeJourney.length - 1,
                    )
                  ] || "Review",
                );
            }}
          >
            {busy
              ? "Saving…"
              : tab === "Review"
                ? "Save review"
                : "Save & continue"}
          </button>
          <button onClick={() => open("")}>
            All experiences & memberships
          </button>
        </footer>
      ) : null}
    </main>
  );
}
