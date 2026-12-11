import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { cleanSingleLine, isLikelyBot, normalizeEmail, sha256Base64Url } from "@/lib/security";
import { enforceRateLimit, requestFingerprint } from "@/lib/taplex-auth";
import {
  NFC_TOKEN_PATTERN,
  cleanAnalyticsMetadata,
  nfcConversionTypes,
  parseUserAgent,
  privacyHashes,
  requestIdentifier,
  resolverHash,
  safeReferrerHost,
  type NfcConversionType,
} from "@/lib/nfc-core";

export type ResolvedNfcTap = {
  id: string;
  status: string;
  ownerUserId?: string | null;
  destinationId?: string | null;
};

export async function recordNfcTap(tag: ResolvedNfcTap, request: Request, destination: string, secure?: {authResult:string;freshnessResult:string;eventId?:string;counter?:number}) {
  if (tag.status !== "active" || isLikelyBot(request.headers.get("user-agent"))) return { recorded: false, deduplicated: false };
  const salt = runtimeEnv.TAP_ANALYTICS_SALT;
  if (!salt) {
    console.warn(JSON.stringify({ event: "nfc.tap.skipped", requestId: requestIdentifier(request), reason: "analytics_not_configured" }));
    return { recorded: false, deduplicated: false };
  }
  if (secure && (secure.authResult !== "VERIFIED" || secure.freshnessResult !== "FRESH" || !secure.eventId)) return {recorded:false,deduplicated:true};
  const timestamp = new Date();
  const eventMinute = timestamp.toISOString().slice(0, 16);
  const { visitorHash, ipHash, sessionHash } = await privacyHashes(request, salt, `tag:${tag.id}`);
  const primaryDedupeKey = secure ? `secure:${secure.eventId}` : await sha256Base64Url(`${tag.id}|${eventMinute}|${visitorHash}`);
  const requestId = requestIdentifier(request);
  const { deviceClass, operatingSystem, browser } = parseUserAgent(request.headers.get("user-agent"));
  const referrerHost = safeReferrerHost(request.headers.get("referer"));
  const db = requireDatabase();
  const insert = await db.prepare(`INSERT OR IGNORE INTO nfc_tap_events
    (id,unit_id,destination_id,event_minute,primary_dedupe_key,visitor_hash,session_hash,ip_hash,request_id,result_status,
     referrer_host,device_class,operating_system,browser,resolved_destination,deduplicated,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,'resolved',?,?,?,?,?,0,?)`)
    .bind(crypto.randomUUID(), tag.id, tag.destinationId ?? null, eventMinute, primaryDedupeKey, visitorHash, sessionHash, ipHash,
      requestId, referrerHost, deviceClass, operatingSystem, browser, destination.slice(0, 2048), timestamp.toISOString()).run();
  const primary = Boolean(insert.meta?.changes);
  if (!primary && secure) return {recorded:false,deduplicated:true};
  if (!primary) {
    await db.prepare(`INSERT INTO nfc_tap_events
      (id,unit_id,destination_id,event_minute,primary_dedupe_key,visitor_hash,session_hash,ip_hash,request_id,result_status,
       referrer_host,device_class,operating_system,browser,resolved_destination,deduplicated,created_at)
      VALUES (?,?,?,?,NULL,?,?,?,?,'resolved',?,?,?,?,?,1,?)`)
      .bind(crypto.randomUUID(), tag.id, tag.destinationId ?? null, eventMinute, visitorHash, sessionHash, ipHash, requestId,
        referrerHost, deviceClass, operatingSystem, browser, destination.slice(0, 2048), timestamp.toISOString()).run();
  } else {
    await db.prepare("UPDATE nfc_units SET tap_count=tap_count+1,last_tapped_at=?,updated_at=? WHERE id=?")
      .bind(timestamp.toISOString(), timestamp.toISOString(), tag.id).run();
  }
  console.info(JSON.stringify({ event: "nfc.tap.resolved", requestId, unitId: tag.id, destinationId: tag.destinationId ?? null, deduplicated: !primary }));
  return { recorded: true, deduplicated: !primary, requestId };
}

export async function recordPublicNfcConversion(raw: Record<string, unknown>, request: Request) {
  assertSameOriginWhenPresent(request);
  const token = String(raw.resolverToken ?? "");
  if (!NFC_TOKEN_PATTERN.test(token)) throw new Error("This TapLex source is invalid.");
  const eventType = String(raw.eventType ?? "") as NfcConversionType;
  if (!nfcConversionTypes.includes(eventType)) throw new Error("Unsupported TapLex event.");
  if (eventType === "purchase") throw new Error("Purchase events require a verified server integration.");
  await ensureDatabaseSchema();
  const fingerprint = await requestFingerprint(request);
  await enforceRateLimit(`nfc-conversion:${await resolverHash(token)}:${fingerprint}`, 180);
  const unit = await activeUnitForToken(token);
  if (!unit) throw new Error("This TapLex source is not active.");
  const salt = runtimeEnv.TAP_ANALYTICS_SALT;
  if (!salt) throw new Error("TapLex analytics are not configured.");
  const { visitorHash, sessionHash } = await privacyHashes(request, salt, `conversion:${unit.id}`);
  const requestId = requestIdentifier(request);
  await requireDatabase().prepare(`INSERT INTO nfc_conversion_events
    (id,unit_id,destination_id,owner_user_id,campaign_id,event_id,event_type,request_id,visitor_hash,session_hash,result_status,metadata_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,'recorded',?)`)
    .bind(crypto.randomUUID(), unit.id, unit.destination_id, unit.owner_user_id, unit.campaign_id, unit.event_id, eventType,
      requestId, visitorHash, sessionHash, JSON.stringify(cleanAnalyticsMetadata(raw.metadata))).run();
  return { recorded: true, requestId };
}

export async function capturePublicNfcLead(raw: Record<string, unknown>, request: Request) {
  assertSameOriginWhenPresent(request);
  if (raw.consent !== true) throw new Error("Consent is required before saving contact information.");
  const token = String(raw.resolverToken ?? "");
  if (!NFC_TOKEN_PATTERN.test(token)) throw new Error("This TapLex source is invalid.");
  const channel = raw.channel === "sms" ? "sms" : raw.channel === "email" ? "email" : null;
  if (!channel) throw new Error("Choose email or SMS updates.");
  const contactValue = normalizeLead(channel, raw.contact);
  await ensureDatabaseSchema();
  const fingerprint = await requestFingerprint(request);
  await enforceRateLimit(`nfc-lead:${await resolverHash(token)}:${fingerprint}`, 12);
  const unit = await activeUnitForToken(token);
  if (!unit?.destination_id || !unit.owner_user_id) throw new Error("This TapLex signup is not active.");
  const consentText = "I agree to receive updates from this creator and can unsubscribe at any time.";
  const now = new Date().toISOString();
  const contactHash = await sha256Base64Url(`${unit.destination_id}|${channel}|${contactValue}`);
  const db = requireDatabase();
  await db.prepare(`INSERT INTO nfc_leads
    (id,unit_id,destination_id,owner_user_id,channel,contact_value,contact_hash,consent_text,consented_at)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(destination_id,channel,contact_hash) DO UPDATE SET consent_text=excluded.consent_text,consented_at=excluded.consented_at`)
    .bind(crypto.randomUUID(), unit.id, unit.destination_id, unit.owner_user_id, channel, contactValue, contactHash, consentText, now).run();
  await recordPublicNfcConversion({ resolverToken: token, eventType: channel === "email" ? "email_signup" : "sms_signup", metadata: { source: "music_experience" } }, request);
  return { saved: true };
}

export async function verifiedNfcAttributionToken(rawToken: unknown) {
  const token = String(rawToken ?? "");
  if (!NFC_TOKEN_PATTERN.test(token)) return null;
  await ensureDatabaseSchema();
  return await activeUnitForToken(token) ? token : null;
}

export async function recordVerifiedNfcPurchase(rawToken: unknown, requestIdValue: unknown, valueCents: unknown) {
  const token = String(rawToken ?? "");
  if (!NFC_TOKEN_PATTERN.test(token)) return { recorded: false };
  await ensureDatabaseSchema();
  const unit = await activeUnitForToken(token);
  if (!unit) return { recorded: false };
  const requestId = cleanSingleLine(requestIdValue, 120);
  const amount = Number(valueCents);
  if (!requestId || !Number.isInteger(amount) || amount < 0 || amount > 100_000_000) return { recorded: false };
  await requireDatabase().prepare(`INSERT INTO nfc_conversion_events
    (id,unit_id,destination_id,owner_user_id,campaign_id,event_id,event_type,request_id,result_status,metadata_json)
    VALUES (?,?,?,?,?,?,'purchase',?,'verified',?)`)
    .bind(crypto.randomUUID(), unit.id, unit.destination_id, unit.owner_user_id, unit.campaign_id, unit.event_id,
      requestId, JSON.stringify({ valueCents: amount, source: "verified_stripe_webhook" })).run();
  return { recorded: true };
}

export async function getOwnedNfcAnalytics(ownerEmail: string, unitId: unknown, fromValue?: unknown, toValue?: unknown) {
  await ensureDatabaseSchema();
  const email = normalizeEmail(ownerEmail);
  const id = String(unitId ?? "");
  const db = requireDatabase();
  const unit = await db.prepare(`SELECT u.id FROM nfc_units u JOIN taplex_users o ON o.id=u.owner_user_id
    WHERE u.id=? AND LOWER(o.email)=? LIMIT 1`).bind(id, email).first<{ id: string }>();
  if (!unit) throw new Error("You do not own that TapLex product.");
  const { from, to } = analyticsRange(fromValue, toValue);
  const [tapSummary, conversions, daily, leads] = await Promise.all([
    db.prepare(`SELECT COUNT(*) total_events,
      SUM(CASE WHEN deduplicated=0 THEN 1 ELSE 0 END) primary_taps,
      COUNT(DISTINCT CASE WHEN deduplicated=0 THEN visitor_hash END) unique_visitors,
      MAX(created_at) last_tap FROM nfc_tap_events WHERE unit_id=? AND created_at>=? AND created_at<?`).bind(id, from, to).first<Record<string, unknown>>(),
    db.prepare(`SELECT event_type,COUNT(*) total FROM nfc_conversion_events
      WHERE unit_id=? AND created_at>=? AND created_at<? GROUP BY event_type ORDER BY total DESC`).bind(id, from, to).all<Record<string, unknown>>(),
    db.prepare(`SELECT SUBSTR(created_at,1,10) day,SUM(CASE WHEN deduplicated=0 THEN 1 ELSE 0 END) taps
      FROM nfc_tap_events WHERE unit_id=? AND created_at>=? AND created_at<? GROUP BY SUBSTR(created_at,1,10) ORDER BY day`).bind(id, from, to).all<Record<string, unknown>>(),
    db.prepare(`SELECT channel,COUNT(*) total FROM nfc_leads WHERE unit_id=? AND created_at>=? AND created_at<? GROUP BY channel`).bind(id, from, to).all<Record<string, unknown>>(),
  ]);
  return { unitId: id, from, to, taps: tapSummary ?? {}, conversions: conversions.results ?? [], daily: daily.results ?? [], leads: leads.results ?? [] };
}

export async function getOwnedNfcLeads(ownerEmail: string, unitId: unknown) {
  await ensureDatabaseSchema();
  const email = normalizeEmail(ownerEmail);
  const id = String(unitId ?? "");
  const result = await requireDatabase().prepare(`SELECT l.channel,l.contact_value,l.consented_at,l.created_at
    FROM nfc_leads l JOIN nfc_units u ON u.id=l.unit_id JOIN taplex_users o ON o.id=u.owner_user_id
    WHERE l.unit_id=? AND LOWER(o.email)=? ORDER BY l.created_at DESC LIMIT 1000`).bind(id, email).all<Record<string, unknown>>();
  return result.results ?? [];
}

type ActiveUnit = { id: string; owner_user_id: string | null; destination_id: string | null; campaign_id: string | null; event_id: string | null };

async function activeUnitForToken(token: string) {
  return requireDatabase().prepare(`SELECT u.id,u.owner_user_id,u.destination_id,d.campaign_id,NULL event_id
    FROM nfc_units u LEFT JOIN nfc_destinations d ON d.id=u.destination_id
    WHERE u.slug_hash=? AND u.status='active' AND (u.destination_id IS NULL OR (d.active=1 AND d.owner_user_id=u.owner_user_id)) LIMIT 1`)
    .bind(await resolverHash(token)).first<ActiveUnit>();
}

function assertSameOriginWhenPresent(request: Request) {
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if ((origin && origin !== requestOrigin) || fetchSite === "cross-site") throw new Error("Cross-site request rejected.");
}

function normalizeLead(channel: "email" | "sms", raw: unknown) {
  const value = cleanSingleLine(raw, 254).toLowerCase();
  if (channel === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error("Enter a valid email address.");
    return value;
  }
  const phone = value.replace(/[^0-9+]/g, "");
  if (!/^\+?[0-9]{10,15}$/.test(phone)) throw new Error("Enter a valid mobile number with area code.");
  return phone;
}

function analyticsRange(fromValue: unknown, toValue: unknown) {
  const fallbackTo = new Date();
  const fallbackFrom = new Date(fallbackTo.getTime() - 30 * 24 * 60 * 60 * 1000);
  const fromDate = fromValue ? new Date(String(fromValue)) : fallbackFrom;
  const toDate = toValue ? new Date(String(toValue)) : fallbackTo;
  if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime()) || fromDate >= toDate) throw new Error("Choose a valid analytics date range.");
  if (toDate.getTime() - fromDate.getTime() > 366 * 24 * 60 * 60 * 1000) throw new Error("Analytics exports are limited to one year at a time.");
  return { from: fromDate.toISOString(), to: toDate.toISOString() };
}
