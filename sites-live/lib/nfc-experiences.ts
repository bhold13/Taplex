import { ensureDatabaseSchema } from "@/lib/database";
import { requireDatabase, runtimeEnv } from "@/lib/runtime";
import { cleanSingleLine, normalizeEmail } from "@/lib/security";
import {
  NFC_PUBLIC_EXPERIENCE_PATTERN,
  NFC_TOKEN_PATTERN,
  allowedHosts,
  createDestinationToken,
  nfcExperienceTypes,
  resolverHash,
  validatedHttpsContentUrl,
  validatedNfcDestination,
  type NfcExperienceType,
  type NfcStatus,
} from "@/lib/nfc-core";

type PublicTagRow = {
  id: string;
  serial_number: string;
  status: NfcStatus;
  product_type: string;
  color: string;
  profile_handle: string | null;
  profile_published: number | null;
  claim_token_hash: string | null;
  purchaser_email: string | null;
};

export type PublicNfcTag = {
  id: string;
  serial_number: string;
  status: NfcStatus;
  product_type: string;
  color: string;
  profile_handle: string | null;
  profile_published: number | null;
  claimMode: "code" | "account" | "support";
};

type ResolutionRow = PublicTagRow & {
  owner_user_id: string | null;
  destination_id: string | null;
  experience_type: string;
  destination_public_token: string | null;
  destination_owner_user_id: string | null;
  destination_type: string | null;
  destination_internal_path: string | null;
  destination_external_url: string | null;
  destination_active: number | null;
};

export type NfcResolution =
  | { ok: true; tag: PublicNfcTag; destination: string; destinationId: string | null; experienceType: string }
  | { ok: false; tag: PublicNfcTag | null; reason: "invalid" | "inventory" | "unclaimed" | "draft" | "frozen" | "disabled" | "transfer_pending" | "retired" | "destination" };

export async function findNfcTagBySlug(slug: string): Promise<PublicNfcTag | null> {
  if (!NFC_TOKEN_PATTERN.test(slug)) return null;
  await ensureDatabaseSchema();
  const row = await requireDatabase().prepare(`SELECT u.id,u.serial_number,u.status,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,
      COALESCE(NULLIF(u.color,''),b.color) color,p.handle profile_handle,p.published profile_published,
      u.claim_token_hash,u.purchaser_email
    FROM nfc_units u JOIN nfc_batches b ON b.id=u.batch_id LEFT JOIN profiles p ON p.id=u.profile_id
    WHERE u.slug_hash=? LIMIT 1`).bind(await resolverHash(slug)).first<PublicTagRow>();
  return row ? publicTag(row) : null;
}

export async function resolveNfcTag(slug: string, asOf = new Date()): Promise<NfcResolution> {
  if (!NFC_TOKEN_PATTERN.test(slug)) return { ok: false, tag: null, reason: "invalid" };
  await ensureDatabaseSchema();
  const row = await requireDatabase().prepare(`SELECT u.id,u.serial_number,u.status,u.owner_user_id,u.destination_id,u.experience_type,
      COALESCE(NULLIF(u.product_type,''),b.product_type) product_type,
      COALESCE(NULLIF(u.color,''),b.color) color,p.handle profile_handle,p.published profile_published,
      u.claim_token_hash,u.purchaser_email,d.public_token destination_public_token,
      d.owner_user_id destination_owner_user_id,d.experience_type destination_type,
      d.internal_path destination_internal_path,d.external_url destination_external_url,d.active destination_active
    FROM nfc_units u
    JOIN nfc_batches b ON b.id=u.batch_id
    LEFT JOIN profiles p ON p.id=u.profile_id
    LEFT JOIN nfc_destinations d ON d.id=u.destination_id
    WHERE u.slug_hash=? LIMIT 1`).bind(await resolverHash(slug)).first<ResolutionRow>();
  if (!row) return { ok: false, tag: null, reason: "invalid" };
  const tag = publicTag(row);
  if (row.status !== "active") return { ok: false, tag, reason: row.status };

  const scheduled = await requireDatabase().prepare(`SELECT s.destination_type,s.destination_url,e.slug experience_slug
    FROM nfc_schedule_rules s LEFT JOIN experiences e ON e.id=s.destination_experience_id
    WHERE s.unit_id=? AND s.enabled=1 AND s.start_at<=? AND s.end_at>? ORDER BY s.priority DESC,s.created_at DESC LIMIT 1`)
    .bind(row.id, asOf.toISOString(), asOf.toISOString()).first<{destination_type:string;destination_url:string|null;experience_slug:string|null}>();
  if (scheduled) {
    if (scheduled.destination_type === "experience" && scheduled.experience_slug) return { ok:true, tag, destination:`/x/${scheduled.experience_slug}?tap=${encodeURIComponent(slug)}`, destinationId:null, experienceType:"experience" };
    const safe = validatedNfcDestination(scheduled.destination_url, allowedHosts(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS), `/t/${slug}`);
    if (safe) return { ok:true, tag, destination:safe, destinationId:null, experienceType:"scheduled" };
  }

  if (row.destination_id) {
    const ownedDestination = row.owner_user_id && row.destination_owner_user_id === row.owner_user_id;
    if (!ownedDestination || !row.destination_active || !row.destination_type) return { ok: false, tag, reason: "destination" };
    // Profile handles can be edited after a band is claimed. Resolve profile
    // destinations from the unit's live profile relationship, not a stale path.
    if (row.destination_type === "taplex_profile" && row.profile_handle && row.profile_published) {
      return { ok: true, tag, destination: `/p/${row.profile_handle}`, destinationId: row.destination_id, experienceType: "taplex_profile" };
    }
    if (row.destination_type === "music") {
      if (!row.destination_public_token || !NFC_PUBLIC_EXPERIENCE_PATTERN.test(row.destination_public_token)) return { ok: false, tag, reason: "destination" };
      return {
        ok: true,
        tag,
        destination: `/x/${row.destination_public_token}?tap=${encodeURIComponent(slug)}`,
        destinationId: row.destination_id,
        experienceType: "music",
      };
    }
    const raw = row.destination_internal_path || row.destination_external_url;
    const safe = validatedNfcDestination(raw, allowedHosts(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS), `/t/${slug}`);
    if (!safe) return { ok: false, tag, reason: "destination" };
    return { ok: true, tag, destination: safe, destinationId: row.destination_id, experienceType: row.destination_type };
  }

  // Backward-compatible destination for already activated customer tags.
  if (row.profile_handle && row.profile_published) {
    return { ok: true, tag, destination: `/p/${row.profile_handle}`, destinationId: null, experienceType: "taplex_profile" };
  }
  return { ok: false, tag, reason: "destination" };
}

export async function saveOwnerNfcDestination(unitId: unknown, ownerEmail: string, raw: Record<string, unknown>, request: Request) {
  await ensureDatabaseSchema();
  const email = normalizeEmail(ownerEmail);
  const db = requireDatabase();
  const unit = await db.prepare(`SELECT u.id,u.owner_user_id,u.destination_id,u.status,o.email owner_email
    FROM nfc_units u JOIN taplex_users o ON o.id=u.owner_user_id
    WHERE u.id=? AND LOWER(o.email)=? LIMIT 1`).bind(String(unitId ?? ""), email)
    .first<{ id: string; owner_user_id: string; destination_id: string | null; status: NfcStatus; owner_email: string }>();
  if (!unit) throw new Error("You do not own that TapLex product.");
  if (["retired", "transfer_pending"].includes(unit.status)) throw new Error("This product cannot change destinations in its current state.");

  const experienceType = String(raw.experienceType ?? "") as NfcExperienceType;
  if (!nfcExperienceTypes.includes(experienceType)) throw new Error("Choose a supported TapLex experience type.");
  const name = cleanSingleLine(raw.name, 100) || experienceLabel(experienceType);
  const campaignId = cleanSingleLine(raw.campaignId, 100) || null;
  const now = new Date().toISOString();
  let destinationId = unit.destination_id;
  let publicToken: string;
  if (destinationId) {
    const existing = await db.prepare("SELECT public_token FROM nfc_destinations WHERE id=? AND owner_user_id=? LIMIT 1")
      .bind(destinationId, unit.owner_user_id).first<{ public_token: string }>();
    if (!existing) destinationId = null;
    publicToken = existing?.public_token ?? createDestinationToken();
  } else {
    publicToken = createDestinationToken();
  }
  destinationId ??= crypto.randomUUID();

  let internalPath: string | null = null;
  let externalUrl: string | null = null;
  let profileId: string | null = null;
  let configuration: Record<string, unknown> = {};
  let music: ReturnType<typeof parseMusicInput> | null = null;

  if (experienceType === "taplex_profile") {
    const requestedProfileId = String(raw.profileId ?? "");
    const profile = await db.prepare("SELECT id,handle FROM profiles WHERE id=? AND owner_email=? LIMIT 1")
      .bind(requestedProfileId, email).first<{ id: string; handle: string }>();
    if (!profile) throw new Error("Choose a TapLex profile that belongs to your account.");
    profileId = profile.id;
    internalPath = `/p/${profile.handle}`;
  } else if (experienceType === "music") {
    music = parseMusicInput(raw.music);
    configuration = { releaseStatus: music.releaseStatus, scheduledReleaseAt: music.scheduledReleaseAt, fanCaptureMode: music.fanCaptureMode };
    internalPath = `/x/${publicToken}`;
  } else if (experienceType === "experience") {
    const experienceId = cleanSingleLine(raw.experienceId, 80);
    const experience = await db.prepare(`SELECT e.id,e.slug,e.experience_type FROM experiences e
      JOIN taplex_users u ON u.id=e.owner_user_id WHERE e.id=? AND LOWER(u.email)=? LIMIT 1`)
      .bind(experienceId, email).first<{ id:string; slug:string; experience_type:string }>();
    if (!experience) throw new Error("Choose an Experience that belongs to your account.");
    internalPath = `/x/${experience.slug}`;
    configuration = { experienceId: experience.id, experienceType: experience.experience_type };
  } else {
    const safe = validatedNfcDestination(raw.destination, allowedHosts(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS), `/t/blocked`);
    if (!safe) throw new Error("Use a safe internal TapLex path or an approved HTTPS destination.");
    if (safe.startsWith("/")) internalPath = safe;
    else externalUrl = safe;
  }

  const destinationStatement = unit.destination_id === destinationId
    ? db.prepare(`UPDATE nfc_destinations SET name=?,experience_type=?,internal_path=?,external_url=?,active=1,
        configuration_json=?,campaign_id=?,updated_at=? WHERE id=? AND owner_user_id=?`)
      .bind(name, experienceType, internalPath, externalUrl, JSON.stringify(configuration), campaignId, now, destinationId, unit.owner_user_id)
    : db.prepare(`INSERT INTO nfc_destinations
        (id,public_token,owner_user_id,name,experience_type,internal_path,external_url,active,configuration_json,campaign_id,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,1,?,?,?,?)`)
      .bind(destinationId, publicToken, unit.owner_user_id, name, experienceType, internalPath, externalUrl, JSON.stringify(configuration), campaignId, now, now);

  const statements: D1PreparedStatement[] = [destinationStatement];
  if (music) {
    statements.push(db.prepare(`INSERT INTO nfc_music_experiences
      (destination_id,artist_name,song_title,cover_artwork_url,audio_url,spotify_url,apple_music_url,youtube_url,soundcloud_url,download_url,download_allowed,fan_capture_mode,tip_url,merchandise_url,booking_url,release_status,scheduled_release_at,active,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)
      ON CONFLICT(destination_id) DO UPDATE SET artist_name=excluded.artist_name,song_title=excluded.song_title,
      cover_artwork_url=excluded.cover_artwork_url,audio_url=excluded.audio_url,spotify_url=excluded.spotify_url,
      apple_music_url=excluded.apple_music_url,youtube_url=excluded.youtube_url,soundcloud_url=excluded.soundcloud_url,
      download_url=excluded.download_url,download_allowed=excluded.download_allowed,fan_capture_mode=excluded.fan_capture_mode,
      tip_url=excluded.tip_url,merchandise_url=excluded.merchandise_url,booking_url=excluded.booking_url,
      release_status=excluded.release_status,scheduled_release_at=excluded.scheduled_release_at,active=1,updated_at=excluded.updated_at`)
      .bind(destinationId, music.artistName, music.songTitle, music.coverArtworkUrl, music.audioUrl, music.spotifyUrl,
        music.appleMusicUrl, music.youtubeUrl, music.soundcloudUrl, music.downloadUrl, music.downloadAllowed ? 1 : 0,
        music.fanCaptureMode, music.tipUrl, music.merchandiseUrl, music.bookingUrl, music.releaseStatus,
        music.scheduledReleaseAt, now, now));
  } else {
    statements.push(db.prepare("DELETE FROM nfc_music_experiences WHERE destination_id=?").bind(destinationId));
  }
  statements.push(db.prepare(`UPDATE nfc_units SET destination_id=?,experience_type=?,profile_id=?,updated_at=?
    WHERE id=? AND owner_user_id=?`).bind(destinationId, experienceType, profileId, now, unit.id, unit.owner_user_id));
  await db.batch(statements);
  await writeDestinationAudit(unit.id, email, unit.owner_user_id, "destination.updated", { destinationId, experienceType, name }, request);
  return { destinationId, experienceType, name, publicPath: experienceType === "music" ? `/x/${publicToken}` : internalPath || externalUrl };
}

export async function createProfileDestinationForClaim(unitId: string, ownerEmail: string, profileId: string, request: Request) {
  // Claiming must honor the profile selected on the activation screen. An
  // Experience connection is metadata until the owner explicitly chooses it
  // as the tag destination after claim.
  return saveOwnerNfcDestination(unitId, ownerEmail, { experienceType: "taplex_profile", profileId, name: "TapLex Profile" }, request);
}

export async function getPublicNfcExperience(publicToken: string) {
  if (!NFC_PUBLIC_EXPERIENCE_PATTERN.test(publicToken)) return null;
  await ensureDatabaseSchema();
  const row = await requireDatabase().prepare(`SELECT d.id,d.public_token,d.name,d.experience_type,d.active,d.campaign_id,
      m.artist_name,m.song_title,m.cover_artwork_url,m.audio_url,m.spotify_url,m.apple_music_url,m.youtube_url,
      m.soundcloud_url,m.download_url,m.download_allowed,m.fan_capture_mode,m.tip_url,m.merchandise_url,
      m.booking_url,m.release_status,m.scheduled_release_at,m.active music_active
    FROM nfc_destinations d LEFT JOIN nfc_music_experiences m ON m.destination_id=d.id
    WHERE d.public_token=? AND d.active=1 LIMIT 1`).bind(publicToken).first<Record<string, unknown>>();
  if (!row || row.experience_type !== "music" || !row.music_active) return null;
  const scheduled = row.release_status === "scheduled" && typeof row.scheduled_release_at === "string" && Date.parse(row.scheduled_release_at) > Date.now();
  return {
    id: String(row.id), publicToken: String(row.public_token), name: String(row.name), campaignId: row.campaign_id ? String(row.campaign_id) : null,
    artistName: String(row.artist_name), songTitle: String(row.song_title), coverArtworkUrl: nullableString(row.cover_artwork_url),
    audioUrl: scheduled ? null : String(row.audio_url), spotifyUrl: nullableString(row.spotify_url), appleMusicUrl: nullableString(row.apple_music_url),
    youtubeUrl: nullableString(row.youtube_url), soundcloudUrl: nullableString(row.soundcloud_url), downloadUrl: row.download_allowed && !scheduled ? nullableString(row.download_url) : null,
    fanCaptureMode: String(row.fan_capture_mode), tipUrl: nullableString(row.tip_url), merchandiseUrl: nullableString(row.merchandise_url),
    bookingUrl: nullableString(row.booking_url), releaseStatus: String(row.release_status), scheduledReleaseAt: nullableString(row.scheduled_release_at), scheduled,
  };
}

function parseMusicInput(value: unknown) {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const mediaHosts = allowedHosts(runtimeEnv.NFC_MEDIA_ALLOWED_HOSTS);
  const outboundHosts = allowedHosts(runtimeEnv.NFC_ALLOWED_DESTINATION_HOSTS);
  const artistName = cleanSingleLine(raw.artistName, 100);
  const songTitle = cleanSingleLine(raw.songTitle, 140);
  const audioUrl = validatedHttpsContentUrl(raw.audioUrl, mediaHosts);
  if (!artistName || !songTitle || !audioUrl) throw new Error("Music experiences require an artist name, song title, and approved secure audio URL.");
  const releaseStatus = ["draft", "scheduled", "published"].includes(String(raw.releaseStatus)) ? String(raw.releaseStatus) : "published";
  let scheduledReleaseAt: string | null = null;
  if (raw.scheduledReleaseAt) {
    const scheduled = new Date(String(raw.scheduledReleaseAt));
    if (!Number.isFinite(scheduled.getTime())) throw new Error("Choose a valid scheduled release time.");
    scheduledReleaseAt = scheduled.toISOString();
  }
  if (releaseStatus === "scheduled" && (!scheduledReleaseAt || Date.parse(scheduledReleaseAt) <= Date.now())) throw new Error("Choose a future scheduled release time.");
  const fanCaptureMode = ["none", "email", "sms", "both"].includes(String(raw.fanCaptureMode)) ? String(raw.fanCaptureMode) : "email";
  const known = {
    spotify: ["open.spotify.com"], apple: ["music.apple.com"], youtube: ["youtube.com", "www.youtube.com", "youtu.be"],
    soundcloud: ["soundcloud.com", "www.soundcloud.com"], payments: ["cash.app", "venmo.com", "www.venmo.com", "paypal.me", "buy.stripe.com", "square.link"],
  };
  return {
    artistName, songTitle, audioUrl,
    coverArtworkUrl: validatedHttpsContentUrl(raw.coverArtworkUrl, mediaHosts),
    spotifyUrl: validatedHttpsContentUrl(raw.spotifyUrl, outboundHosts, known.spotify),
    appleMusicUrl: validatedHttpsContentUrl(raw.appleMusicUrl, outboundHosts, known.apple),
    youtubeUrl: validatedHttpsContentUrl(raw.youtubeUrl, outboundHosts, known.youtube),
    soundcloudUrl: validatedHttpsContentUrl(raw.soundcloudUrl, outboundHosts, known.soundcloud),
    downloadUrl: validatedHttpsContentUrl(raw.downloadUrl, mediaHosts),
    downloadAllowed: raw.downloadAllowed === true,
    fanCaptureMode,
    tipUrl: validatedHttpsContentUrl(raw.tipUrl, outboundHosts, known.payments),
    merchandiseUrl: validatedHttpsContentUrl(raw.merchandiseUrl, outboundHosts),
    bookingUrl: validatedHttpsContentUrl(raw.bookingUrl, outboundHosts),
    releaseStatus, scheduledReleaseAt,
  };
}

function publicTag(row: PublicTagRow): PublicNfcTag {
  return {
    id: row.id,
    serial_number: row.serial_number,
    status: row.status,
    product_type: row.product_type,
    color: row.color,
    profile_handle: row.profile_handle,
    profile_published: row.profile_published,
    claimMode: "account",
  };
}

function experienceLabel(type: NfcExperienceType) {
  return type.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function nullableString(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

async function writeDestinationAudit(unitId: string, actorEmail: string, actorUserId: string, action: string, metadata: Record<string, unknown>, request: Request) {
  const requestId = cleanSingleLine(request.headers.get("cf-ray") || request.headers.get("x-request-id"), 120) || crypto.randomUUID();
  await requireDatabase().prepare(`INSERT INTO nfc_audit_logs
    (id,unit_id,actor_email,actor_user_id,actor_role,action,metadata_json,request_hash,request_id)
    VALUES (?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(), unitId, normalizeEmail(actorEmail), actorUserId, "user", action,
      JSON.stringify(metadata).slice(0, 2000), await resolverHash(`${actorUserId}|${requestId}`), requestId).run();
}
