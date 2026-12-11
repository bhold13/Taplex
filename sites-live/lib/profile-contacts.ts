import { isConfiguredAdmin } from "@/lib/admin";
import type { ProfileContactSettings } from "@/lib/profile-model";
import { isLikelyBot, cleanSingleLine, normalizeEmail } from "@/lib/security";
import { enforceRateLimit, requestFingerprint } from "@/lib/taplex-auth";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";

export const CONTACT_CONSENT_VERSION = "2026-08-28-v1";
export const CONTACT_SOURCES = ["nfc", "qr", "direct_profile", "social", "custom_link", "unknown"] as const;
export type ContactSource = typeof CONTACT_SOURCES[number];

export function contactSourceFromValue(value: unknown, fallback: ContactSource = "direct_profile"): ContactSource {
  const source = String(value ?? "").toLowerCase();
  return CONTACT_SOURCES.includes(source as ContactSource) ? source as ContactSource : fallback;
}

const DEFAULT_SETTINGS: Omit<ProfileContactSettings, "emailDigestAvailable"> = {
  enabled: false,
  title: "Join My Phone/Email List",
  description: "Share your contact details so we can stay connected.",
  showLastName: true,
  showHowWeMet: true,
  showMessage: true,
  showEmailConsent: true,
  showSmsConsent: true,
  digestFrequency: "off",
  consentLanguageVersion: CONTACT_CONSENT_VERSION,
};

type SettingsRow = {
  enabled: number;
  title: string;
  description: string;
  show_last_name: number;
  show_how_we_met: number;
  show_message: number;
  show_email_consent: number;
  show_sms_consent: number;
  digest_frequency: string;
  consent_language_version: string;
};

type ContactOwnerRow = {
  profile_id: string;
  owner_user_id: string;
  owner_email: string;
  display_name: string;
  enabled: number;
  title: string;
  description: string;
  show_last_name: number;
  show_how_we_met: number;
  show_message: number;
  show_email_consent: number;
  show_sms_consent: number;
  digest_frequency: string;
  last_digest_at: string | null;
  consent_language_version: string;
};

type ContactRow = {
  id: string;
  profile_id: string;
  first_name: string;
  last_name: string;
  normalized_email: string;
  normalized_phone: string;
  social_platform: string;
  social_handle: string;
  how_we_met: string;
  message: string;
  owner_notes: string;
  email_consent: number;
  email_consent_timestamp: string | null;
  sms_consent: number;
  sms_consent_timestamp: string | null;
  email_unsubscribed_at: string | null;
  sms_unsubscribed_at: string | null;
  consent_language_version: string;
  source: string;
  latest_interaction_at: string;
  created_at: string;
};

export type ProfileContact = {
  id: string;
  profileId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  socialPlatform: string;
  socialHandle: string;
  howWeMet: string;
  message: string;
  notes: string;
  emailConsent: boolean;
  emailConsentTimestamp: string | null;
  smsConsent: boolean;
  smsConsentTimestamp: string | null;
  emailUnsubscribedAt: string | null;
  smsUnsubscribedAt: string | null;
  source: ContactSource;
  latestInteractionAt: string;
  createdAt: string;
};

export type ProfileContactDashboard = {
  profile: { id: string; handle: string; displayName: string };
  contacts: ProfileContact[];
  analytics: { views: number; submissions: number; successfulConnections: number; conversionRate: number };
};

let contactSchemaPromise: Promise<void> | null = null;

export function ensureProfileContactSchema() {
  if (!contactSchemaPromise) {
    const db = requireDatabase();
    contactSchemaPromise = db.batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_settings (
        profile_id TEXT PRIMARY KEY NOT NULL, owner_user_id TEXT NOT NULL, enabled INTEGER DEFAULT 0 NOT NULL,
        title TEXT DEFAULT 'Join My Phone/Email List' NOT NULL, description TEXT DEFAULT 'Share your contact details so we can stay connected.' NOT NULL,
        show_last_name INTEGER DEFAULT 1 NOT NULL, show_how_we_met INTEGER DEFAULT 1 NOT NULL, show_message INTEGER DEFAULT 1 NOT NULL,
        show_email_consent INTEGER DEFAULT 1 NOT NULL, show_sms_consent INTEGER DEFAULT 1 NOT NULL,
        digest_frequency TEXT DEFAULT 'off' NOT NULL, last_digest_at TEXT, consent_language_version TEXT DEFAULT '2026-08-28-v1' NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
        FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE, FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE
      )`),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_settings_owner_idx ON profile_contact_settings (owner_user_id)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS profile_contacts (
        id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, first_name TEXT NOT NULL,
        last_name TEXT DEFAULT '' NOT NULL, normalized_email TEXT DEFAULT '' NOT NULL, normalized_phone TEXT DEFAULT '' NOT NULL,
        social_platform TEXT DEFAULT '' NOT NULL, social_handle TEXT DEFAULT '' NOT NULL,
        how_we_met TEXT DEFAULT '' NOT NULL, message TEXT DEFAULT '' NOT NULL, owner_notes TEXT DEFAULT '' NOT NULL,
        email_consent INTEGER DEFAULT 0 NOT NULL, email_consent_timestamp TEXT, sms_consent INTEGER DEFAULT 0 NOT NULL,
        sms_consent_timestamp TEXT, email_unsubscribed_at TEXT, sms_unsubscribed_at TEXT, consent_language_version TEXT NOT NULL,
        source TEXT DEFAULT 'unknown' NOT NULL, latest_interaction_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
        FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE, FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE
      )`),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contacts_profile_created_idx ON profile_contacts (profile_id, created_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contacts_owner_created_idx ON profile_contacts (owner_user_id, created_at)"),
      db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profile_contacts_profile_email_unique ON profile_contacts (profile_id, normalized_email) WHERE normalized_email <> ''"),
      db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profile_contacts_profile_phone_unique ON profile_contacts (profile_id, normalized_phone) WHERE normalized_phone <> ''"),
      db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_interactions (
        id TEXT PRIMARY KEY NOT NULL, contact_id TEXT NOT NULL, profile_id TEXT NOT NULL, source TEXT DEFAULT 'unknown' NOT NULL,
        how_we_met TEXT DEFAULT '' NOT NULL, message TEXT DEFAULT '' NOT NULL, email_consent_observed INTEGER DEFAULT 0 NOT NULL,
        sms_consent_observed INTEGER DEFAULT 0 NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
        FOREIGN KEY (contact_id) REFERENCES profile_contacts(id) ON DELETE CASCADE, FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
      )`),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_interactions_contact_idx ON profile_contact_interactions (contact_id, created_at)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_consent_events (
        id TEXT PRIMARY KEY NOT NULL, contact_id TEXT NOT NULL, profile_id TEXT NOT NULL, channel TEXT NOT NULL, action TEXT NOT NULL,
        language_version TEXT NOT NULL, source TEXT DEFAULT 'unknown' NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
        FOREIGN KEY (contact_id) REFERENCES profile_contacts(id) ON DELETE CASCADE, FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
      )`),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_consent_events_contact_idx ON profile_contact_consent_events (contact_id, channel, created_at)"),
      db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_events (
        id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, event_type TEXT NOT NULL, source TEXT DEFAULT 'unknown' NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
      )`),
      db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_events_profile_idx ON profile_contact_events (profile_id, event_type, created_at)"),
    ]).then(() => undefined).catch((error) => {
      contactSchemaPromise = null;
      throw error;
    });
  }
  return contactSchemaPromise;
}

export async function getProfileContactSettings(profileId: string, ownerView = false): Promise<ProfileContactSettings> {
  await ensureProfileContactSchema();
  const row = await requireDatabase().prepare(`SELECT enabled,title,description,show_last_name,show_how_we_met,show_message,
    show_email_consent,show_sms_consent,digest_frequency,consent_language_version
    FROM profile_contact_settings WHERE profile_id=? LIMIT 1`).bind(profileId).first<SettingsRow>();
  return row ? settingsFromRow(row, ownerView) : { ...DEFAULT_SETTINGS, emailDigestAvailable: ownerView && Boolean(runtimeEnv.RESEND_API_KEY) };
}

export async function saveProfileContactSettings(profileId: string, ownerEmail: string, displayName: string, raw: unknown) {
  await ensureProfileContactSchema();
  const settings = parseContactSettings(raw);
  const email = normalizeEmail(ownerEmail);
  const db = requireDatabase();
  await db.prepare("INSERT OR IGNORE INTO taplex_users (id,email,display_name) VALUES (?,?,?)")
    .bind(crypto.randomUUID(), email, cleanSingleLine(displayName, 80) || email.split("@")[0] || "TapLex member").run();
  const owner = await db.prepare("SELECT id FROM taplex_users WHERE email=? LIMIT 1").bind(email).first<{ id: string }>();
  if (!owner) throw new Error("Your connection settings could not be linked to your account.");
  await db.prepare(`INSERT INTO profile_contact_settings
    (profile_id,owner_user_id,enabled,title,description,show_last_name,show_how_we_met,show_message,show_email_consent,show_sms_consent,digest_frequency,last_digest_at,consent_language_version,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,CASE WHEN ?='off' THEN NULL ELSE CURRENT_TIMESTAMP END,?,CURRENT_TIMESTAMP)
    ON CONFLICT(profile_id) DO UPDATE SET owner_user_id=excluded.owner_user_id,enabled=excluded.enabled,title=excluded.title,
      description=excluded.description,show_last_name=excluded.show_last_name,show_how_we_met=excluded.show_how_we_met,
      show_message=excluded.show_message,show_email_consent=excluded.show_email_consent,show_sms_consent=excluded.show_sms_consent,
      last_digest_at=CASE WHEN profile_contact_settings.digest_frequency<>excluded.digest_frequency THEN excluded.last_digest_at ELSE profile_contact_settings.last_digest_at END,
      digest_frequency=excluded.digest_frequency,consent_language_version=excluded.consent_language_version,updated_at=CURRENT_TIMESTAMP`)
    .bind(profileId, owner.id, boolInt(settings.enabled), settings.title, settings.description, boolInt(settings.showLastName),
      boolInt(settings.showHowWeMet), boolInt(settings.showMessage), boolInt(settings.showEmailConsent), boolInt(settings.showSmsConsent),
      settings.digestFrequency, settings.digestFrequency, CONTACT_CONSENT_VERSION).run();
  return { ...settings, emailDigestAvailable: Boolean(runtimeEnv.RESEND_API_KEY), consentLanguageVersion: CONTACT_CONSENT_VERSION };
}

export async function recordProfileContactView(profileId: string, rawSource: unknown, request: Request) {
  if (isLikelyBot(request.headers.get("user-agent"))) return;
  await ensureProfileContactSchema();
  const enabled = await requireDatabase().prepare("SELECT enabled FROM profile_contact_settings WHERE profile_id=? LIMIT 1")
    .bind(profileId).first<{ enabled: number }>();
  if (!enabled?.enabled) return;
  await recordEvent(profileId, "view", normalizeSource(rawSource));
}

export async function submitProfileContact(request: Request, raw: unknown) {
  await ensureProfileContactSchema();
  if (!raw || typeof raw !== "object") throw new ContactInputError("Contact details are required.");
  const input = raw as Record<string, unknown>;
  const profileId = String(input.profileId ?? "");
  if (!isUuid(profileId)) throw new ContactInputError("This contact form is unavailable.");
  const source = normalizeSource(input.source);
  const isExchange = input.action === "exchange";
  const owner = await contactOwner(profileId, isExchange);
  if (!owner || (!owner.enabled && !isExchange)) throw new ContactInputError("This contact form is unavailable.", 404);
  if (cleanSingleLine(input.website, 120)) return { profileName: owner.display_name, contactId: "", duplicate: false };
  if (isLikelyBot(request.headers.get("user-agent"))) throw new ContactInputError("This contact form could not be submitted.", 400);
  try {
    await enforceRateLimit(`profile-contact:${profileId}:${await requestFingerprint(request)}`, 8);
  } catch (error) {
    throw new ContactInputError(error instanceof Error ? error.message : "Too many attempts. Please try again later.", 429);
  }
  await recordEvent(profileId, "submission", source);

  const firstName = cleanSingleLine(input.firstName, 80);
  const lastName = owner.show_last_name ? cleanSingleLine(input.lastName, 80) : "";
  const email = normalizeContactEmail(input.email);
  const phone = normalizePhone(input.phone);
  const socialPlatform = normalizeSocialPlatform(input.socialPlatform);
  const socialHandle = normalizeSocialHandle(input.socialHandle);
  const howWeMet = owner.show_how_we_met ? cleanSingleLine(input.howWeMet, 180) : "";
  const message = owner.show_message ? cleanMultiline(input.message, 1000) : "";
  const emailConsent = Boolean(owner.show_email_consent) && input.emailConsent === true;
  const smsConsent = Boolean(owner.show_sms_consent) && input.smsConsent === true;
  if (!firstName) throw new ContactInputError("Add your first name.");
  if (!email && !phone) throw new ContactInputError("Add a valid email address or phone number.");
  if (socialHandle && !socialPlatform) throw new ContactInputError("Choose one social platform for your @username.");
  if (emailConsent && !email) throw new ContactInputError("Add an email address before choosing email updates.");
  if (smsConsent && !phone) throw new ContactInputError("Add a phone number before choosing text updates.");

  const matches = await findMatchingContacts(profileId, email, phone);
  if (matches.length > 1) throw new ContactInputError("These contact details match separate records. Ask the profile owner to review them.", 409);
  const now = new Date().toISOString();
  let contact: ContactRow | null = matches[0] ?? null;
  let duplicate = Boolean(contact);
  if (!contact) {
    const id = crypto.randomUUID();
    try {
      await requireDatabase().prepare(`INSERT INTO profile_contacts
        (id,profile_id,owner_user_id,first_name,last_name,normalized_email,normalized_phone,social_platform,social_handle,how_we_met,message,email_consent,email_consent_timestamp,sms_consent,sms_consent_timestamp,consent_language_version,source,latest_interaction_at,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, profileId, owner.owner_user_id, firstName, lastName, email, phone, socialPlatform, socialHandle, howWeMet, message,
          boolInt(emailConsent), emailConsent ? now : null, boolInt(smsConsent), smsConsent ? now : null,
          owner.consent_language_version, source, now, now, now).run();
      contact = await getContact(id);
    } catch {
      const raced = await findMatchingContacts(profileId, email, phone);
      if (raced.length !== 1) throw new ContactInputError("Your information could not be saved. Please try again.", 409);
      contact = raced[0] ?? null;
      duplicate = true;
    }
  }
  if (!contact) throw new ContactInputError("Your information could not be saved. Please try again.", 500);
  const emailConsentAction = emailConsent && (!duplicate || !contact.email_consent || contact.email_unsubscribed_at)
    ? contact.email_unsubscribed_at ? "resubscribed" : "opt_in"
    : null;
  const smsConsentAction = smsConsent && (!duplicate || !contact.sms_consent || contact.sms_unsubscribed_at)
    ? contact.sms_unsubscribed_at ? "resubscribed" : "opt_in"
    : null;
  if (duplicate) contact = await updateDuplicateContact(contact, { firstName, lastName, email, phone, socialPlatform, socialHandle, howWeMet, message, emailConsent, smsConsent, source, now, languageVersion: owner.consent_language_version });

  const statements = [
    requireDatabase().prepare(`INSERT INTO profile_contact_interactions
      (id,contact_id,profile_id,source,how_we_met,message,email_consent_observed,sms_consent_observed,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), contact.id, profileId, source, howWeMet, message, boolInt(emailConsent), boolInt(smsConsent), now),
    requireDatabase().prepare("INSERT INTO profile_contact_events (id,profile_id,event_type,source,created_at) VALUES (?,?,?,?,?)")
      .bind(crypto.randomUUID(), profileId, "success", source, now),
  ];
  if (emailConsentAction) statements.push(consentStatement(contact.id, profileId, "email", emailConsentAction, owner.consent_language_version, source, now));
  if (smsConsentAction) statements.push(consentStatement(contact.id, profileId, "sms", smsConsentAction, owner.consent_language_version, source, now));
  await requireDatabase().batch(statements);

  try { await maybeSendDigest(owner, new URL(request.url).origin); }
  catch (error) { console.error("TapLex connection digest delivery failed", error instanceof Error ? error.message : "Unknown email error"); }
  return { profileName: owner.display_name, contactId: contact.id, duplicate };
}

export async function getProfileContactDashboard(ownerEmail: string, requestedProfileId?: string | null): Promise<ProfileContactDashboard> {
  await ensureProfileContactSchema();
  const profile = await authorizedProfile(ownerEmail, requestedProfileId);
  if (!profile) throw new ContactAccessError();
  const db = requireDatabase();
  const [contactResult, eventResult] = await Promise.all([
    db.prepare(`SELECT id,profile_id,first_name,last_name,normalized_email,normalized_phone,social_platform,social_handle,how_we_met,message,owner_notes,
      email_consent,email_consent_timestamp,sms_consent,sms_consent_timestamp,email_unsubscribed_at,sms_unsubscribed_at,
      consent_language_version,source,latest_interaction_at,created_at FROM profile_contacts WHERE profile_id=? ORDER BY created_at DESC`)
      .bind(profile.id).all<ContactRow>(),
    db.prepare("SELECT event_type,COUNT(*) total FROM profile_contact_events WHERE profile_id=? GROUP BY event_type")
      .bind(profile.id).all<{ event_type: string; total: number }>(),
  ]);
  const totals = Object.fromEntries((eventResult.results ?? []).map((row) => [row.event_type, Number(row.total)]));
  const views = totals.view ?? 0;
  const successfulConnections = totals.success ?? 0;
  return {
    profile,
    contacts: (contactResult.results ?? []).map(mapContact),
    analytics: {
      views,
      submissions: totals.submission ?? 0,
      successfulConnections,
      conversionRate: views ? Math.round((successfulConnections / views) * 1000) / 10 : 0,
    },
  };
}

export async function updateProfileContact(ownerEmail: string, requestedProfileId: string | null, raw: unknown) {
  if (!raw || typeof raw !== "object") throw new ContactInputError("Connection update is required.");
  const input = raw as Record<string, unknown>;
  const profile = await authorizedProfile(ownerEmail, requestedProfileId);
  if (!profile) throw new ContactAccessError();
  const id = String(input.id ?? "");
  if (!isUuid(id)) throw new ContactInputError("Connection not found.", 404);
  const db = requireDatabase();
  const contact = await db.prepare("SELECT id,consent_language_version FROM profile_contacts WHERE id=? AND profile_id=? LIMIT 1")
    .bind(id, profile.id).first<{ id: string; consent_language_version: string }>();
  if (!contact) throw new ContactInputError("Connection not found.", 404);
  const action = String(input.action ?? "notes");
  if (action === "notes") {
    const notes = cleanMultiline(input.notes, 1000);
    await db.prepare("UPDATE profile_contacts SET owner_notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND profile_id=?")
      .bind(notes, id, profile.id).run();
    return { notes };
  }
  if (action !== "unsubscribe_email" && action !== "unsubscribe_sms") throw new ContactInputError("Choose a valid connection update.");
  const channel = action === "unsubscribe_email" ? "email" : "sms";
  const consentColumn = channel === "email" ? "email_consent" : "sms_consent";
  const unsubscribeColumn = channel === "email" ? "email_unsubscribed_at" : "sms_unsubscribed_at";
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE profile_contacts SET ${consentColumn}=0,${unsubscribeColumn}=COALESCE(${unsubscribeColumn},?),updated_at=? WHERE id=? AND profile_id=?`).bind(now, now, id, profile.id),
    consentStatement(id, profile.id, channel, "unsubscribed", contact.consent_language_version, "unknown", now),
  ]);
  return { channel, unsubscribedAt: now };
}

export function filterProfileContacts(contacts: ProfileContact[], filters: URLSearchParams) {
  const query = cleanSingleLine(filters.get("q"), 120).toLowerCase();
  const source = normalizeSourceFilter(filters.get("source"));
  const emailConsent = normalizeConsentFilter(filters.get("emailConsent"));
  const smsConsent = normalizeConsentFilter(filters.get("smsConsent"));
  const from = safeDate(filters.get("from"), false);
  const to = safeDate(filters.get("to"), true);
  const filtered = contacts.filter((contact) => {
    if (query && !`${contact.firstName} ${contact.lastName} ${contact.email} ${contact.phone} ${contact.socialPlatform} ${contact.socialHandle} ${contact.howWeMet} ${contact.message} ${contact.notes}`.toLowerCase().includes(query)) return false;
    if (source && contact.source !== source) return false;
    if (emailConsent !== null && contact.emailConsent !== emailConsent) return false;
    if (smsConsent !== null && contact.smsConsent !== smsConsent) return false;
    const createdAt = Date.parse(contact.createdAt);
    if (from !== null && createdAt < from) return false;
    if (to !== null && createdAt > to) return false;
    return true;
  });
  return filters.get("sort") === "oldest" ? filtered.reverse() : filtered;
}

export function profileContactsCsv(contacts: ProfileContact[]) {
  const header = ["first name", "last name", "email", "phone", "social platform", "social handle", "date connected", "source", "how we met", "email consent", "email consent date", "SMS consent", "SMS consent date", "notes"];
  const rows = contacts.map((contact) => [contact.firstName, contact.lastName, contact.email, contact.phone, contact.socialPlatform, contact.socialHandle, contact.createdAt, contact.source,
    contact.howWeMet, contact.emailConsent ? "yes" : "no", contact.emailConsentTimestamp ?? "", contact.smsConsent ? "yes" : "no",
    contact.smsConsentTimestamp ?? "", contact.notes || contact.message]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export class ContactInputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export class ContactAccessError extends Error {
  status = 403;
  constructor() { super("You do not have access to that profile's connections."); }
}

function parseContactSettings(raw: unknown): Omit<ProfileContactSettings, "emailDigestAvailable" | "consentLanguageVersion"> {
  const input = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const title = cleanSingleLine(input.title, 70) || DEFAULT_SETTINGS.title;
  const description = cleanSingleLine(input.description, 180) || DEFAULT_SETTINGS.description;
  const requestedDigest = String(input.digestFrequency ?? "off");
  const digestFrequency = runtimeEnv.RESEND_API_KEY && (requestedDigest === "daily" || requestedDigest === "weekly") ? requestedDigest : "off";
  return {
    enabled: input.enabled === true,
    title,
    description,
    showLastName: input.showLastName !== false,
    showHowWeMet: input.showHowWeMet !== false,
    showMessage: input.showMessage !== false,
    showEmailConsent: input.showEmailConsent !== false,
    showSmsConsent: input.showSmsConsent !== false,
    digestFrequency,
  };
}

function settingsFromRow(row: SettingsRow, ownerView: boolean): ProfileContactSettings {
  return {
    enabled: Boolean(row.enabled),
    title: row.title || DEFAULT_SETTINGS.title,
    description: row.description || DEFAULT_SETTINGS.description,
    showLastName: Boolean(row.show_last_name),
    showHowWeMet: Boolean(row.show_how_we_met),
    showMessage: Boolean(row.show_message),
    showEmailConsent: Boolean(row.show_email_consent),
    showSmsConsent: Boolean(row.show_sms_consent),
    digestFrequency: row.digest_frequency === "daily" || row.digest_frequency === "weekly" ? row.digest_frequency : "off",
    emailDigestAvailable: ownerView && Boolean(runtimeEnv.RESEND_API_KEY),
    consentLanguageVersion: row.consent_language_version || CONTACT_CONSENT_VERSION,
  };
}

async function contactOwner(profileId: string, allowExchange = false) {
  return requireDatabase().prepare(`SELECT p.id profile_id,COALESCE(s.owner_user_id,u.id) owner_user_id,p.owner_email,p.display_name,COALESCE(s.enabled,0) enabled,
    COALESCE(s.title,'Exchange contacts') title,COALESCE(s.description,'Share your contact details so you can stay connected.') description,
    COALESCE(s.show_last_name,1) show_last_name,COALESCE(s.show_how_we_met,1) show_how_we_met,COALESCE(s.show_message,1) show_message,
    COALESCE(s.show_email_consent,1) show_email_consent,COALESCE(s.show_sms_consent,1) show_sms_consent,COALESCE(s.digest_frequency,'off') digest_frequency,
    s.last_digest_at,COALESCE(s.consent_language_version,?) consent_language_version
    FROM profiles p LEFT JOIN profile_contact_settings s ON s.profile_id=p.id LEFT JOIN taplex_users u ON LOWER(u.email)=LOWER(p.owner_email)
    WHERE p.id=? AND p.published=1 AND (?=1 OR COALESCE(s.enabled,0)=1) LIMIT 1`).bind(CONTACT_CONSENT_VERSION, profileId, allowExchange ? 1 : 0).first<ContactOwnerRow>();
}

async function authorizedProfile(ownerEmail: string, requestedProfileId?: string | null) {
  const email = normalizeEmail(ownerEmail);
  const db = requireDatabase();
  if (requestedProfileId && isConfiguredAdmin(email) && isUuid(requestedProfileId)) {
    return db.prepare("SELECT id,handle,display_name FROM profiles WHERE id=? LIMIT 1").bind(requestedProfileId)
      .first<{ id: string; handle: string; display_name: string }>().then((row) => row ? ({ id: row.id, handle: row.handle, displayName: row.display_name }) : null);
  }
  const row = await db.prepare("SELECT id,handle,display_name FROM profiles WHERE owner_email=? ORDER BY updated_at DESC LIMIT 1")
    .bind(email).first<{ id: string; handle: string; display_name: string }>();
  if (requestedProfileId && requestedProfileId !== row?.id) return null;
  return row ? { id: row.id, handle: row.handle, displayName: row.display_name } : null;
}

async function findMatchingContacts(profileId: string, email: string, phone: string) {
  if (!email && !phone) return [];
  const result = await requireDatabase().prepare(`SELECT id,profile_id,first_name,last_name,normalized_email,normalized_phone,social_platform,social_handle,how_we_met,message,owner_notes,
    email_consent,email_consent_timestamp,sms_consent,sms_consent_timestamp,email_unsubscribed_at,sms_unsubscribed_at,
    consent_language_version,source,latest_interaction_at,created_at FROM profile_contacts
    WHERE profile_id=? AND ((?<>'' AND normalized_email=?) OR (?<>'' AND normalized_phone=?)) ORDER BY created_at ASC LIMIT 2`)
    .bind(profileId, email, email, phone, phone).all<ContactRow>();
  return result.results ?? [];
}

async function getContact(id: string) {
  return requireDatabase().prepare(`SELECT id,profile_id,first_name,last_name,normalized_email,normalized_phone,social_platform,social_handle,how_we_met,message,owner_notes,
    email_consent,email_consent_timestamp,sms_consent,sms_consent_timestamp,email_unsubscribed_at,sms_unsubscribed_at,
    consent_language_version,source,latest_interaction_at,created_at FROM profile_contacts WHERE id=? LIMIT 1`).bind(id).first<ContactRow>();
}

async function updateDuplicateContact(contact: ContactRow, input: { firstName: string; lastName: string; email: string; phone: string; socialPlatform: string; socialHandle: string; howWeMet: string; message: string; emailConsent: boolean; smsConsent: boolean; source: ContactSource; now: string; languageVersion: string }) {
  const emailConsent = input.emailConsent ? 1 : contact.email_consent;
  const smsConsent = input.smsConsent ? 1 : contact.sms_consent;
  await requireDatabase().prepare(`UPDATE profile_contacts SET
    first_name=CASE WHEN first_name='' THEN ? ELSE first_name END,last_name=CASE WHEN last_name='' THEN ? ELSE last_name END,
    normalized_email=CASE WHEN normalized_email='' THEN ? ELSE normalized_email END,normalized_phone=CASE WHEN normalized_phone='' THEN ? ELSE normalized_phone END,
    social_platform=CASE WHEN social_platform='' THEN ? ELSE social_platform END,social_handle=CASE WHEN social_handle='' THEN ? ELSE social_handle END,
    how_we_met=CASE WHEN how_we_met='' THEN ? ELSE how_we_met END,message=CASE WHEN message='' THEN ? ELSE message END,
    email_consent=?,email_consent_timestamp=CASE WHEN ?=1 AND email_unsubscribed_at IS NOT NULL THEN ? WHEN ?=1 THEN COALESCE(email_consent_timestamp,?) ELSE email_consent_timestamp END,
    email_unsubscribed_at=CASE WHEN ?=1 THEN NULL ELSE email_unsubscribed_at END,
    sms_consent=?,sms_consent_timestamp=CASE WHEN ?=1 AND sms_unsubscribed_at IS NOT NULL THEN ? WHEN ?=1 THEN COALESCE(sms_consent_timestamp,?) ELSE sms_consent_timestamp END,
    sms_unsubscribed_at=CASE WHEN ?=1 THEN NULL ELSE sms_unsubscribed_at END,
    consent_language_version=?,latest_interaction_at=?,updated_at=? WHERE id=? AND profile_id=?`)
    .bind(input.firstName, input.lastName, input.email, input.phone, input.socialPlatform, input.socialHandle, input.howWeMet, input.message,
      emailConsent, boolInt(input.emailConsent), input.now, boolInt(input.emailConsent), input.now, boolInt(input.emailConsent),
      smsConsent, boolInt(input.smsConsent), input.now, boolInt(input.smsConsent), input.now, boolInt(input.smsConsent),
      input.languageVersion, input.now, input.now, contact.id, contact.profile_id).run();
  return await getContact(contact.id) ?? contact;
}

async function recordEvent(profileId: string, eventType: "view" | "submission" | "success", source: ContactSource) {
  await requireDatabase().prepare("INSERT INTO profile_contact_events (id,profile_id,event_type,source) VALUES (?,?,?,?)")
    .bind(crypto.randomUUID(), profileId, eventType, source).run();
}

function consentStatement(contactId: string, profileId: string, channel: string, action: string, languageVersion: string, source: ContactSource, createdAt: string) {
  return requireDatabase().prepare(`INSERT INTO profile_contact_consent_events
    (id,contact_id,profile_id,channel,action,language_version,source,created_at) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(crypto.randomUUID(), contactId, profileId, channel, action, languageVersion, source, createdAt);
}

async function maybeSendDigest(owner: ContactOwnerRow, origin: string) {
  if (!runtimeEnv.RESEND_API_KEY || owner.digest_frequency === "off") return;
  const interval = owner.digest_frequency === "weekly" ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const lastDigestAt = owner.last_digest_at ? Date.parse(owner.last_digest_at) : Date.now();
  if (!Number.isFinite(lastDigestAt) || Date.now() - lastDigestAt < interval) return;
  const since = owner.last_digest_at ?? new Date(Date.now() - interval).toISOString();
  const db = requireDatabase();
  const [totals, sourceRows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) total,SUM(CASE WHEN normalized_email<>'' THEN 1 ELSE 0 END) emails,
      SUM(CASE WHEN normalized_phone<>'' THEN 1 ELSE 0 END) phones FROM profile_contacts WHERE profile_id=? AND created_at>?`)
      .bind(owner.profile_id, since).first<{ total: number; emails: number; phones: number }>(),
    db.prepare("SELECT source,COUNT(*) total FROM profile_contacts WHERE profile_id=? AND created_at>? GROUP BY source ORDER BY total DESC")
      .bind(owner.profile_id, since).all<{ source: string; total: number }>(),
  ]);
  if (!totals?.total) return;
  const viewUrl = new URL("/my-connections", origin).toString();
  const sourceText = (sourceRows.results ?? []).map((row) => `${row.source}: ${row.total}`).join(", ") || "unknown";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${runtimeEnv.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": `taplex-connections-${owner.profile_id}-${since.slice(0, 10)}` },
    body: JSON.stringify({
      from: runtimeEnv.PASSWORD_RESET_FROM_EMAIL || "TapLex <accounts@taplex.co>",
      to: [owner.owner_email],
      subject: `${totals.total} new TapLex connection${totals.total === 1 ? "" : "s"}`,
      text: `${totals.total} new connections\nWith email: ${totals.emails || 0}\nWith phone: ${totals.phones || 0}\nBy source: ${sourceText}\n\nView Connections: ${viewUrl}`,
      html: `<div style="background:#080808;color:#f4eee3;padding:36px;font-family:Arial,sans-serif"><div style="max-width:560px;margin:auto;border:1px solid #d6a84e;border-radius:18px;padding:32px"><p style="color:#d6a84e;letter-spacing:.16em;font-weight:800">TAPLEX</p><h1 style="font-family:Georgia,serif;font-weight:400">${totals.total} new connection${totals.total === 1 ? "" : "s"}</h1><p style="color:#c7c0b6;line-height:1.7">With email: <b>${totals.emails || 0}</b><br>With phone: <b>${totals.phones || 0}</b><br>By source: ${escapeHtml(sourceText)}</p><p style="margin:28px 0"><a href="${escapeHtml(viewUrl)}" style="display:inline-block;background:#d6a84e;color:#080808;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:800">View Connections</a></p><p style="color:#8e877d;font-size:12px">For privacy, contact details and notes are available only inside your secure TapLex dashboard.</p></div></div>`,
    }),
  });
  if (!response.ok) throw new Error(`Email provider returned ${response.status}.`);
  await db.prepare("UPDATE profile_contact_settings SET last_digest_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE profile_id=?")
    .bind(owner.profile_id).run();
}

function mapContact(row: ContactRow): ProfileContact {
  return {
    id: row.id,
    profileId: row.profile_id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.normalized_email,
    phone: row.normalized_phone,
    socialPlatform: row.social_platform,
    socialHandle: row.social_handle,
    howWeMet: row.how_we_met,
    message: row.message,
    notes: row.owner_notes,
    emailConsent: Boolean(row.email_consent) && !row.email_unsubscribed_at,
    emailConsentTimestamp: row.email_consent_timestamp,
    smsConsent: Boolean(row.sms_consent) && !row.sms_unsubscribed_at,
    smsConsentTimestamp: row.sms_consent_timestamp,
    emailUnsubscribedAt: row.email_unsubscribed_at,
    smsUnsubscribedAt: row.sms_unsubscribed_at,
    source: normalizeSource(row.source),
    latestInteractionAt: row.latest_interaction_at,
    createdAt: row.created_at,
  };
}

function normalizeContactEmail(value: unknown) {
  const email = normalizeEmail(value);
  if (!email) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ContactInputError("Add a valid email address.");
  return email;
}

function normalizePhone(value: unknown) {
  const raw = cleanSingleLine(value, 40);
  if (!raw) return "";
  if (!/^[0-9+().\-\s]+$/.test(raw)) throw new ContactInputError("Add a valid phone number.");
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) throw new ContactInputError("Add a valid phone number.");
  if (digits.length === 10) return `+1${digits}`;
  return `+${digits}`;
}

const SOCIAL_PLATFORMS = new Set(["instagram", "tiktok", "linkedin", "x", "facebook", "youtube", "threads", "other"]);
function normalizeSocialPlatform(value: unknown) {
  const platform = cleanSingleLine(value, 24).toLowerCase();
  return SOCIAL_PLATFORMS.has(platform) ? platform : "";
}
function normalizeSocialHandle(value: unknown) {
  const handle = cleanSingleLine(value, 80).replace(/^@+/, "").replace(/\s+/g, "");
  if (!handle) return "";
  if (!/^[a-zA-Z0-9._-]+$/.test(handle)) throw new ContactInputError("Enter only your social @username, not a full link.");
  return `@${handle}`;
}

function cleanMultiline(value: unknown, maxLength: number) {
  return String(value ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim().slice(0, maxLength);
}

function normalizeSource(value: unknown): ContactSource {
  const source = String(value ?? "").toLowerCase();
  return CONTACT_SOURCES.includes(source as ContactSource) ? source as ContactSource : "unknown";
}

function normalizeSourceFilter(value: unknown): ContactSource | null {
  const source = String(value ?? "").toLowerCase();
  return source && CONTACT_SOURCES.includes(source as ContactSource) ? source as ContactSource : null;
}

function normalizeConsentFilter(value: unknown) {
  return value === "yes" ? true : value === "no" ? false : null;
}

function safeDate(value: unknown, endOfDay: boolean) {
  const input = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const time = Date.parse(`${input}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isFinite(time) ? time : null;
}

function csvCell(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function boolInt(value: boolean) { return value ? 1 : 0; }
function isUuid(value: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character); }
