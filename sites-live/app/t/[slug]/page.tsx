import { authenticateSecureTag } from "@/lib/nfc-secure";
import TapLexVerified from "@/components/nfc/taplex-verified";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getTapLexUser } from "@/app/user-auth";
import TagActivation from "@/components/nfc/tag-activation";
import { appleAuthConfigured } from "@/lib/apple-auth";
import { recordNfcTap } from "@/lib/nfc-analytics";
import { resolveNfcTag } from "@/lib/nfc-experiences";
import { runtimeEnv, runInBackground } from "@/lib/runtime";
import { getOrCreateProfile, listOwnerProfiles } from "@/lib/profiles";

export const dynamic = "force-dynamic";

export default async function TagPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string; source?: string; asOf?: string; e?: string | string[]; c?: string | string[] }> }) {
  const { slug } = await params;
  const query = await searchParams;
  const preview = query.preview === "1";
  const selected = query.asOf && Number.isFinite(Date.parse(query.asOf)) ? new Date(query.asOf) : new Date();
  let secure: Awaited<ReturnType<typeof authenticateSecureTag>> | null = null;
  if (!preview) {
    try {
      const incoming = await headers(), params = new URLSearchParams();
      for (const name of ["e","c"] as const) for (const value of Array.isArray(query[name]) ? query[name] : query[name] ? [query[name]] : []) params.append(name, value!);
      secure = await authenticateSecureTag(slug, params, new Request(`https://taplex.co/t/${slug}`, {headers:Object.fromEntries(incoming.entries())}));
      if (secure.authResult === "UNKNOWN_TAG") return <Unavailable reason="invalid" />;
      if (!secure.allowed) return <main className="claim-shell"><section className="claim-card"><TapLexVerified state={secure.authResult === "SECURITY_NOT_CONFIGURED" ? "Security Check Unavailable" : "Authentication Failed"}/><h1>Unable to verify this secure tap.</h1><p>Tap the physical product again. If this continues, contact its owner.</p></section></main>;
    } catch {return <main className="claim-shell"><section className="claim-card"><TapLexVerified state="Security Check Unavailable"/><p>Please try again shortly.</p></section></main>;}
  }
  let resolution;
  try { resolution = await resolveNfcTag(slug, selected); }
  catch (error) {
    console.error(JSON.stringify({ event: "nfc.resolver.failed", message: error instanceof Error ? error.message : "unknown" }));
    return <Unavailable reason="destination" />;
  }
  const tag = resolution.tag;
  if (!tag) return <Unavailable reason={resolution.ok ? "destination" : resolution.reason} />;
  if (!preview && resolution.ok) {
    try {
      const incoming = await headers();
      runInBackground(recordNfcTap({ id: tag.id, status: tag.status, destinationId: resolution.destinationId },
        new Request(`https://taplex.co/t/${slug}`, { headers: Object.fromEntries(incoming.entries()) }), resolution.destination, secure?.mode === "NTAG424DNA" ? secure : undefined));
    } catch (error) {
      console.error(JSON.stringify({ event: "nfc.tap.logging_failed", message: error instanceof Error ? error.message : "unknown" }));
    }
    redirect(withConnectionSource(resolution.destination, query.source === "qr" ? "qr" : "nfc"));
  }
  if (!preview && tag.status !== "unclaimed") return <Unavailable reason={resolution.ok ? "destination" : resolution.reason} serial={tag.serial_number} />;
  const user = await getTapLexUser();
  if (user && tag.status === "unclaimed" && !preview) await getOrCreateProfile(user);
  const profiles = user ? await listOwnerProfiles(user.email) : [];
  return <TagActivation tag={tag} slug={slug} user={user} preview={preview} googleConfigured={Boolean(runtimeEnv.GOOGLE_CLIENT_ID)} appleConfigured={appleAuthConfigured()} profiles={profiles} sdm={secure?.mode === "NTAG424DNA" ? {e:typeof query.e === "string"?query.e:"",c:typeof query.c === "string"?query.c:""}:undefined} />;
}

function withConnectionSource(destination: string, source: "nfc" | "qr") {
  try {
    const url = new URL(destination, "https://taplex.co");
    if (url.origin !== "https://taplex.co" || !url.pathname.startsWith("/p/")) return destination;
    url.searchParams.set("source", source);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return destination;
  }
}

function Unavailable({ reason, serial }: { reason: string; serial?: string }) {
  const message = reason === "frozen" ? "This TapLex product is temporarily frozen for security."
    : reason === "disabled" ? "This TapLex experience has been disabled by its owner."
    : reason === "retired" ? "This TapLex product has been retired."
    : reason === "transfer_pending" ? "A secure ownership transfer is currently in progress."
    : reason === "draft" || reason === "inventory" ? "This TapLex experience is still being prepared."
    : "This TapLex experience is not currently available.";
  return <main className="event-unavailable"><section><p className="eyebrow"><span /> TapLex NFC</p><h1>NFC Experience Unavailable</h1><p>{message} Please contact the product owner or TapLex support if you believe this is an error.</p>{serial ? <small>{serial}</small> : null}</section></main>;
}
