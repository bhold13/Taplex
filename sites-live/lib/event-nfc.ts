import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { cleanSingleLine, isLikelyBot, normalizeEmail, sha256Base64Url } from "@/lib/security";
import {
  allowedHosts,
  parseUserAgent,
  privacyHashes,
  requestIdentifier,
  validatedNfcDestination,
} from "@/lib/nfc-core";
import { requestFingerprint } from "@/lib/taplex-auth";

const CODE = /^[A-Z0-9]{3,24}$/;
const TAG = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;
const tagTypes = new Set(["attendee", "vip", "vendor", "speaker", "sponsor", "staff"]);
const tagStatuses = new Set(["active", "inactive", "lost", "disabled", "retired"]);
const eventStatuses = new Set(["draft", "active", "inactive", "closed"]);

export function normalizeEventCode(value: string) { const clean = value.trim().toUpperCase(); return CODE.test(clean) ? clean : null; }
export function normalizeTagId(value: string) { const clean = value.trim().toUpperCase(); return TAG.test(clean) ? clean : null; }
export function isEventTagType(value: string): value is string { return tagTypes.has(value); }
export function isEventTagStatus(value: string): value is string { return tagStatuses.has(value); }

export function validatedEventDestination(value: unknown, currentPath = "") {
  const approvedHosts = [...new Set([
    ...allowedHosts(runtimeEnv.EVENT_NFC_ALLOWED_DESTINATION_HOSTS),
    ...allowedHosts(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS),
  ])];
  return validatedNfcDestination(value, approvedHosts, currentPath);
}

export type EventTagRow = {
  id: string;
  event_id: string;
  event_code: string;
  tag_id: string;
  tag_type: string;
  status: string;
  destination_url: string | null;
  default_destination: string;
  event_status: string;
  start_date: string | null;
  end_date: string | null;
  tap_count: number;
  last_tapped_at: string | null;
};

export async function findEventTag(eventCode: string, tagId: string): Promise<EventTagRow | null> {
  await ensureDatabaseSchema();
  return requireDatabase().prepare(`SELECT t.*,e.default_destination,e.status event_status,e.start_date,e.end_date
    FROM event_nfc_tags t INNER JOIN event_nfc_events e ON e.id=t.event_id
    WHERE t.event_code=? AND t.tag_id=? LIMIT 1`).bind(eventCode, tagId).first<EventTagRow>();
}

export function eventTagIsAvailable(tag: EventTagRow, now = Date.now()) {
  if (tag.event_status !== "active" || tag.status !== "active") return false;
  const start = tag.start_date ? Date.parse(tag.start_date) : null;
  const end = tag.end_date ? Date.parse(tag.end_date) : null;
  if (start !== null && (!Number.isFinite(start) || now < start)) return false;
  if (end !== null && (!Number.isFinite(end) || now > end)) return false;
  return true;
}

export async function recordEventTap(tag: EventTagRow, request: Request, destination: string) {
  if (isLikelyBot(request.headers.get("user-agent"))) return { recorded: false, deduplicated: false };
  const salt = runtimeEnv.TAP_ANALYTICS_SALT;
  if (!salt) {
    console.warn(JSON.stringify({ event: "event_nfc.tap.skipped", requestId: requestIdentifier(request), reason: "analytics_not_configured" }));
    return { recorded: false, deduplicated: false };
  }
  const db = requireDatabase();
  const timestamp = new Date();
  const dedupeMinute = timestamp.toISOString().slice(0, 16);
  const { visitorHash, sessionHash, ipHash } = await privacyHashes(request, salt, `event:${tag.event_code}:${tag.tag_id}`);
  const primaryDedupeKey = await sha256Base64Url(`${tag.event_code}|${tag.tag_id}|${visitorHash}|${dedupeMinute}`);
  const requestId = requestIdentifier(request);
  const { deviceClass, operatingSystem, browser } = parseUserAgent(request.headers.get("user-agent"));
  const referrer = (request.headers.get("referer") ?? "").slice(0, 500);
  const insert = await db.prepare(`INSERT OR IGNORE INTO event_nfc_taps
    (id,event_id,event_code,tag_id,tag_type,timestamp,destination,resolved_destination,result_status,request_id,
     user_agent_category,operating_system,browser,referrer,visitor_hash,session_hash,ip_hash,dedupe_minute,primary_dedupe_key,deduplicated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`)
    .bind(crypto.randomUUID(), tag.event_id, tag.event_code, tag.tag_id, tag.tag_type, timestamp.toISOString(), destination,
      destination, "resolved", requestId, deviceClass, operatingSystem, browser, referrer, visitorHash, sessionHash, ipHash,
      dedupeMinute, primaryDedupeKey).run();
  const primary = Boolean(insert.meta?.changes);
  if (!primary) {
    await db.prepare(`INSERT INTO event_nfc_taps
      (id,event_id,event_code,tag_id,tag_type,timestamp,destination,resolved_destination,result_status,request_id,
       user_agent_category,operating_system,browser,referrer,visitor_hash,session_hash,ip_hash,dedupe_minute,primary_dedupe_key,deduplicated)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)`)
      .bind(crypto.randomUUID(), tag.event_id, tag.event_code, tag.tag_id, tag.tag_type, timestamp.toISOString(), destination,
        destination, "resolved", requestId, deviceClass, operatingSystem, browser, referrer, visitorHash, sessionHash, ipHash, dedupeMinute).run();
  } else {
    await db.prepare("UPDATE event_nfc_tags SET tap_count=tap_count+1,last_tapped_at=?,updated_at=? WHERE id=?")
      .bind(timestamp.toISOString(), timestamp.toISOString(), tag.id).run();
  }
  console.info(JSON.stringify({ event: "event_nfc.tap.resolved", requestId, eventCode: tag.event_code, tagId: tag.tag_id, deduplicated: !primary }));
  return { recorded: true, deduplicated: !primary, requestId };
}

export async function listEventNfcEvents() {
  await ensureDatabaseSchema();
  const result = await requireDatabase().prepare(`SELECT e.id,e.event_code,e.event_name,e.client_name,e.status,e.start_date,e.end_date,e.default_destination,
      COUNT(t.id) tag_count,SUM(CASE WHEN t.status='active' THEN 1 ELSE 0 END) active_tags,COALESCE(SUM(t.tap_count),0) tap_count
    FROM event_nfc_events e LEFT JOIN event_nfc_tags t ON t.event_id=e.id
    GROUP BY e.id ORDER BY e.created_at DESC LIMIT 200`).all<Record<string, unknown>>();
  return result.results ?? [];
}

export async function getEventAdminSummary(eventCode: string) {
  await ensureDatabaseSchema();
  const db = requireDatabase();
  const [event, tags, stats] = await Promise.all([
    db.prepare("SELECT * FROM event_nfc_events WHERE event_code=? LIMIT 1").bind(eventCode).first<Record<string, unknown>>(),
    db.prepare("SELECT id,event_code,tag_id,tag_type,status,destination_url,nfc_uid,tap_count,last_tapped_at FROM event_nfc_tags WHERE event_code=? ORDER BY tag_id").bind(eventCode).all<Record<string, unknown>>(),
    db.prepare(`SELECT SUM(CASE WHEN deduplicated=0 THEN 1 ELSE 0 END) total_taps,
      COUNT(DISTINCT CASE WHEN deduplicated=0 THEN visitor_hash END) unique_visitors,
      COUNT(DISTINCT tag_id) unique_tags,MAX(timestamp) last_tap FROM event_nfc_taps WHERE event_code=?`).bind(eventCode).first<Record<string, unknown>>(),
  ]);
  if (!event) throw new Error("Event not found.");
  return { event, tags: tags.results ?? [], stats: stats ?? { total_taps: 0, unique_visitors: 0, unique_tags: 0, last_tap: null } };
}

export async function getEventPage(eventCode: string) {
  await ensureDatabaseSchema();
  return requireDatabase().prepare(`SELECT event_code,event_name,client_name,status,start_date,end_date
    FROM event_nfc_events WHERE event_code=? LIMIT 1`).bind(eventCode).first<{
      event_code: string; event_name: string; client_name: string; status: string; start_date: string | null; end_date: string | null;
    }>();
}

export async function createEventNfcEvent(actorEmail: string, input: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const eventCode = normalizeEventCode(String(input.eventCode || "E" + crypto.randomUUID().replaceAll("-", "").slice(0,15)));
  const eventName = cleanSingleLine(input.eventName, 120);
  const clientName = cleanSingleLine(input.clientName, 120);
  const status = eventStatuses.has(String(input.status)) ? String(input.status) : "draft";
  const startDate = optionalIso(input.startDate);
  const endDate = optionalIso(input.endDate);
  if (!eventCode || !eventName || !clientName) throw new Error("Event code, name, and client are required.");
  if (startDate && endDate && startDate >= endDate) throw new Error("Event end time must be after its start time.");
  const requestedDestination = String(input.defaultDestination ?? "").trim();
  const destination = requestedDestination
    ? validatedEventDestination(requestedDestination)
    : `/events/${eventCode}`;
  if (!destination) throw new Error("Use a valid internal TapLex path or an approved HTTPS destination.");
  const db = requireDatabase();
  const exists = await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=? LIMIT 1").bind(eventCode).first<{ id: string }>();
  if (exists) throw new Error("That event code already exists.");
  const owner = await db.prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1").bind(normalizeEmail(actorEmail)).first<{ id: string }>();
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO event_nfc_events
    (id,event_code,event_name,client_name,owner_user_id,status,start_date,end_date,default_destination)
    VALUES (?,?,?,?,?,?,?,?,?)`).bind(id, eventCode, eventName, clientName, owner?.id ?? null, status, startDate, endDate, destination).run();
  await writeEventAudit(actorEmail, "event.created", { eventCode, eventName, clientName, status }, request);
  return { id, eventCode };
}

export async function createEventNfcTag(actorEmail: string, input: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const eventCode = normalizeEventCode(String(input.eventCode ?? ""));
  const tagId = normalizeTagId(String(input.tagId ?? ""));
  const tagType = String(input.tagType ?? "attendee");
  const status = String(input.status ?? "active");
  if (!eventCode || !tagId || !isEventTagType(tagType) || !isEventTagStatus(status)) throw new Error("Enter a valid event tag.");
  const destination = input.destinationUrl ? validatedEventDestination(input.destinationUrl, `/e/${eventCode}/${tagId}`) : null;
  if (input.destinationUrl && !destination) throw new Error("Use a valid internal TapLex path or an approved HTTPS destination.");
  const db = requireDatabase();
  const event = await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=? LIMIT 1").bind(eventCode).first<{ id: string }>();
  if (!event) throw new Error("Create the event before adding tags.");
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO event_nfc_tags (id,event_id,event_code,tag_id,tag_type,status,destination_url,nfc_uid)
    VALUES (?,?,?,?,?,?,?,?)`).bind(id, event.id, eventCode, tagId, tagType, status, destination, cleanSingleLine(input.nfcUid, 100) || null).run();
  await writeEventAudit(actorEmail, "event.tag_created", { eventCode, tagId, tagType, status }, request);
  return { id, eventCode, tagId, resolverUrl: `https://taplex.co/e/${eventCode}/${tagId}` };
}

export async function createEventNfcTagBatch(actorEmail: string, input: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const eventCode = normalizeEventCode(String(input.eventCode ?? ""));
  const prefix = String(input.prefix ?? "").trim().toUpperCase();
  const count = Number(input.count);
  const tagType = String(input.tagType ?? "attendee");
  if (!eventCode || !/^[A-Z0-9][A-Z0-9_-]{0,25}$/.test(prefix) || !Number.isInteger(count) || count < 1 || count > 100 || !isEventTagType(tagType)) {
    throw new Error("Choose an event, a valid prefix, an audience, and 1 to 100 bands.");
  }
  const db = requireDatabase();
  const event = await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=? LIMIT 1").bind(eventCode).first<{ id: string }>();
  if (!event) throw new Error("Create the event before adding bands.");
  const existing = await db.prepare("SELECT tag_id FROM event_nfc_tags WHERE event_code=?").bind(eventCode).all<{tag_id:string}>();
  const used = new Set((existing.results ?? []).map(row => row.tag_id));
  const ids: string[] = [];
  for (let number = 1; ids.length < count; number++) {
    const id = `${prefix}${String(number).padStart(3, "0")}`;
    if (!normalizeTagId(id)) throw new Error("The band prefix is too long for this batch.");
    if (!used.has(id)) ids.push(id);
    if (number > 100000) throw new Error("No available band IDs remain for this prefix.");
  }
  await db.batch(ids.map(tagId => db.prepare(`INSERT INTO event_nfc_tags
    (id,event_id,event_code,tag_id,tag_type,status,destination_url,nfc_uid)
    VALUES (?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), event.id, eventCode, tagId, tagType, "active", null, null)));
  await writeEventAudit(actorEmail, "event.tag_batch_created", { eventCode, count, prefix, tagType }, request);
  return { eventCode, count: ids.length, firstTagId: ids[0], lastTagId: ids[ids.length - 1] };
}

export async function updateEventTag(actorEmail: string, eventCode: string, tagId: string, input: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const db = requireDatabase();
  const tag = await findEventTag(eventCode, tagId);
  if (!tag) throw new Error("Tag not found.");
  let destination = tag.destination_url;
  if (input.destinationUrl !== undefined) {
    const requested = String(input.destinationUrl ?? "").trim();
    destination = requested ? validatedEventDestination(requested, `/e/${eventCode}/${tagId}`) : null;
    if (requested && !destination) throw new Error("Use a valid internal TapLex path or an approved HTTPS destination.");
  }
  const status = input.status === undefined ? tag.status : String(input.status);
  if (!isEventTagStatus(status)) throw new Error("Invalid tag status.");
  await db.prepare("UPDATE event_nfc_tags SET destination_url=?,status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
    .bind(destination, status, tag.id).run();
  await writeEventAudit(actorEmail, "event.tag_updated", { eventCode, tagId, status, destination }, request);
  return { destinationUrl: destination, status };
}

function optionalIso(value: unknown) {
  if (!value) return null;
  const date = new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw new Error("Use a valid event date and time.");
  return date.toISOString();
}

async function writeEventAudit(actorEmail: string, action: string, metadata: Record<string, unknown>, request: Request) {
  const requestId = requestIdentifier(request);
  await requireDatabase().prepare(`INSERT INTO nfc_audit_logs
    (id,actor_email,actor_user_id,actor_role,action,metadata_json,request_hash,request_id)
    VALUES (?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), normalizeEmail(actorEmail), null, "admin", action,
      JSON.stringify(metadata).slice(0, 2000), await requestFingerprint(request), requestId).run();
}

// Removal keeps issued URLs reserved and preserves analytics and membership history.
export async function removeEventNfcRecord(actorEmail: string, input: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const code = normalizeEventCode(String(input.eventCode || ""));
  const tag = input.tagId ? normalizeTagId(String(input.tagId)) : null;
  if (!code || (input.tagId && !tag)) throw new Error("Choose a valid event or tag.");
  if (String(input.confirmation) !== (tag || code)) throw new Error("Confirm the exact tag ID or event code.");
  const db = requireDatabase();
  const row = await db.prepare("SELECT id FROM event_nfc_events WHERE event_code=?").bind(code).first<{id:string}>();
  if (!row) throw new Error("Event not found.");
  const result = tag
    ? await db.prepare("UPDATE event_nfc_tags SET status='retired',updated_at=CURRENT_TIMESTAMP WHERE event_code=? AND tag_id=?").bind(code,tag).run()
    : await db.prepare("UPDATE event_nfc_events SET status='closed',updated_at=CURRENT_TIMESTAMP WHERE event_code=?").bind(code).run();
  if (!result.meta.changes) throw new Error("Record not found.");
  await writeEventAudit(actorEmail, tag ? "event.tag_removed" : "event.removed", {eventCode:code,tagId:tag}, request);
  return {removed:true,historyPreserved:true};
}
