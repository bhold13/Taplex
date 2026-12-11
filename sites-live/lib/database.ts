import { requireDatabase, runtimeEnv, currentRuntimeRequest } from "@/lib/runtime";

// Never retain a pending D1 promise across Cloudflare requests. A canceled
// initiating request must not leave every subsequent tap awaiting its I/O.
const SCHEMA_VERSION = "2026-11-11-booking-email-v1";
export function ensureDatabaseSchema(): Promise<void> {
  const scope = currentRuntimeRequest();
  if (!scope) return initializeSchema();
  if (!scope.schemaPromise) {
    scope.schemaPromise = initializeSchema().catch((error) => {
      scope.schemaPromise = undefined;
      throw error;
    });
  }
  return scope.schemaPromise;
}

async function initializeSchema() {
  const db = requireDatabase();
  try {
    const applied = await db.prepare("SELECT id FROM app_migrations WHERE id=? LIMIT 1").bind(SCHEMA_VERSION).first();
    if (applied) {
      await repairProfileFromRuntimeConfig();
      return;
    }
  } catch (error) {
    // Only a fresh database may lack the migration ledger. Fail other errors.
    if (!/no such table.*app_migrations/i.test(String(error))) throw error;
  }
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT DEFAULT '' NOT NULL,
      price_cents INTEGER NOT NULL,
      currency TEXT DEFAULT 'usd' NOT NULL,
      inventory INTEGER DEFAULT 0 NOT NULL,
      track_inventory INTEGER DEFAULT 0 NOT NULL,
      active INTEGER DEFAULT 1 NOT NULL,
      image_key TEXT,
      image_alt TEXT DEFAULT '' NOT NULL,
      profile_id TEXT,
      category TEXT DEFAULT 'TapLex Gear' NOT NULL,
      product_type TEXT DEFAULT 'physical' NOT NULL,
      variants_json TEXT DEFAULT '[]' NOT NULL,
      requires_shipping INTEGER DEFAULT 1 NOT NULL,
      pickup_available INTEGER DEFAULT 0 NOT NULL,
      taxable INTEGER DEFAULT 1 NOT NULL,
      nfc_reserve_required INTEGER DEFAULT 0 NOT NULL,
      archived INTEGER DEFAULT 0 NOT NULL,
      sort_order INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE SET NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS products_slug_unique ON products (slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS products_active_idx ON products (active, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS products_profile_store_idx ON products (profile_id, active, archived, sort_order)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS product_images (
      id TEXT PRIMARY KEY NOT NULL,
      product_id TEXT NOT NULL,
      image_key TEXT NOT NULL,
      alt_text TEXT DEFAULT '' NOT NULL,
      sort_order INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS product_images_product_order_idx ON product_images (product_id, sort_order)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS app_migrations (
      id TEXT PRIMARY KEY NOT NULL,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY NOT NULL,
      checkout_session_id TEXT NOT NULL,
      status TEXT NOT NULL,
      amount_total INTEGER DEFAULT 0 NOT NULL,
      currency TEXT DEFAULT 'usd' NOT NULL,
      customer_email TEXT,
      cart_json TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS orders_checkout_session_unique ON orders (checkout_session_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY NOT NULL,
      owner_email TEXT NOT NULL,
      handle TEXT NOT NULL,
      display_name TEXT NOT NULL,
      headline TEXT DEFAULT '' NOT NULL,
      bio TEXT DEFAULT '' NOT NULL,
      skin TEXT DEFAULT 'obsidian' NOT NULL,
      social_icon_style TEXT DEFAULT 'brand' NOT NULL,
      avatar_key TEXT,
      contact_email TEXT DEFAULT '' NOT NULL,
      contact_phone TEXT DEFAULT '' NOT NULL,
      location_city TEXT DEFAULT '' NOT NULL,
      location_region TEXT DEFAULT '' NOT NULL,
      location_country TEXT DEFAULT '' NOT NULL,
      location_postal_code TEXT DEFAULT '' NOT NULL,
      location_latitude REAL,
      location_longitude REAL,
      location_visibility TEXT DEFAULT 'city_state' NOT NULL,
      nearby_discovery INTEGER DEFAULT 0 NOT NULL,
      published INTEGER DEFAULT 0 NOT NULL,
      plan TEXT DEFAULT 'free' NOT NULL,
      pro_unlocked_at TEXT,
      pro_expires_at TEXT,
      stripe_customer_id TEXT,
      stripe_subscription_id TEXT,
      stripe_connected_account_id TEXT,
      stripe_payouts_status TEXT DEFAULT 'not_connected' NOT NULL,
      pro_source TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profiles_owner_email_unique ON profiles (owner_email)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profiles_handle_unique ON profiles (handle)"),
    db.prepare("CREATE INDEX IF NOT EXISTS profiles_published_idx ON profiles (published, handle)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_links (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      kind TEXT DEFAULT 'link' NOT NULL,
      platform TEXT DEFAULT 'website' NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      description TEXT DEFAULT '' NOT NULL,
      price_label TEXT DEFAULT '' NOT NULL,
      duration_minutes INTEGER,
      active INTEGER DEFAULT 1 NOT NULL,
      sort_order INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_links_profile_order_idx ON profile_links (profile_id, kind, sort_order)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_gallery_items (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      image_key TEXT NOT NULL,
      caption TEXT DEFAULT '' NOT NULL,
      alt_text TEXT DEFAULT '' NOT NULL,
      sort_order INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_gallery_profile_order_idx ON profile_gallery_items (profile_id, sort_order)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS promo_codes (
      code TEXT PRIMARY KEY NOT NULL,
      description TEXT DEFAULT '' NOT NULL,
      max_redemptions INTEGER NOT NULL,
      redemption_count INTEGER DEFAULT 0 NOT NULL,
      active INTEGER DEFAULT 1 NOT NULL,
      duration_days INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS promo_redemptions (
      id TEXT PRIMARY KEY NOT NULL,
      code TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      redeemed_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (code) REFERENCES promo_codes(code) ON UPDATE NO ACTION ON DELETE NO ACTION,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_profile_unique ON promo_redemptions (profile_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS promo_redemptions_code_idx ON promo_redemptions (code, redeemed_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_bookings (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      service_link_id TEXT NOT NULL,
      service_title TEXT NOT NULL,
      requested_date TEXT NOT NULL,
      requested_time TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_email TEXT DEFAULT '' NOT NULL,
      customer_phone TEXT DEFAULT '' NOT NULL,
      notes TEXT DEFAULT '' NOT NULL,
      status TEXT DEFAULT 'pending' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS booking_email_notifications (
      booking_id TEXT PRIMARY KEY NOT NULL,
      status TEXT DEFAULT 'pending' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES profile_bookings(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_bookings_profile_date_idx ON profile_bookings (profile_id, requested_date, requested_time)"),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_bookings_status_idx ON profile_bookings (profile_id, status, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS taplex_users (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT,
      password_salt TEXT,
      google_sub TEXT,
      apple_sub TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS taplex_users_email_unique ON taplex_users (email)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS taplex_users_google_sub_unique ON taplex_users (google_sub)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS taplex_sessions (
      token_hash TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (user_id) REFERENCES taplex_users(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS taplex_sessions_user_idx ON taplex_sessions (user_id, expires_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL,
      connected_profile_id TEXT NOT NULL,
      note TEXT DEFAULT '' NOT NULL,
      met_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE,
      FOREIGN KEY (connected_profile_id) REFERENCES profiles(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS connections_owner_profile_unique ON connections (owner_user_id, connected_profile_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS connections_owner_met_idx ON connections (owner_user_id, met_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_settings (
      profile_id TEXT PRIMARY KEY NOT NULL,
      owner_user_id TEXT NOT NULL,
      enabled INTEGER DEFAULT 0 NOT NULL,
      title TEXT DEFAULT 'Join My Phone/Email List' NOT NULL,
      description TEXT DEFAULT 'Share your contact details so we can stay connected.' NOT NULL,
      show_last_name INTEGER DEFAULT 1 NOT NULL,
      show_how_we_met INTEGER DEFAULT 1 NOT NULL,
      show_message INTEGER DEFAULT 1 NOT NULL,
      show_email_consent INTEGER DEFAULT 1 NOT NULL,
      show_sms_consent INTEGER DEFAULT 1 NOT NULL,
      digest_frequency TEXT DEFAULT 'off' NOT NULL,
      last_digest_at TEXT,
      consent_language_version TEXT DEFAULT '2026-08-28-v1' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_settings_owner_idx ON profile_contact_settings (owner_user_id)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_contacts (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT DEFAULT '' NOT NULL,
      normalized_email TEXT DEFAULT '' NOT NULL,
      normalized_phone TEXT DEFAULT '' NOT NULL,
      social_platform TEXT DEFAULT '' NOT NULL,
      social_handle TEXT DEFAULT '' NOT NULL,
      how_we_met TEXT DEFAULT '' NOT NULL,
      message TEXT DEFAULT '' NOT NULL,
      owner_notes TEXT DEFAULT '' NOT NULL,
      email_consent INTEGER DEFAULT 0 NOT NULL,
      email_consent_timestamp TEXT,
      sms_consent INTEGER DEFAULT 0 NOT NULL,
      sms_consent_timestamp TEXT,
      email_unsubscribed_at TEXT,
      sms_unsubscribed_at TEXT,
      consent_language_version TEXT NOT NULL,
      source TEXT DEFAULT 'unknown' NOT NULL,
      latest_interaction_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contacts_profile_created_idx ON profile_contacts (profile_id, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contacts_owner_created_idx ON profile_contacts (owner_user_id, created_at)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profile_contacts_profile_email_unique ON profile_contacts (profile_id, normalized_email) WHERE normalized_email <> ''"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS profile_contacts_profile_phone_unique ON profile_contacts (profile_id, normalized_phone) WHERE normalized_phone <> ''"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_interactions (
      id TEXT PRIMARY KEY NOT NULL,
      contact_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      source TEXT DEFAULT 'unknown' NOT NULL,
      how_we_met TEXT DEFAULT '' NOT NULL,
      message TEXT DEFAULT '' NOT NULL,
      email_consent_observed INTEGER DEFAULT 0 NOT NULL,
      sms_consent_observed INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (contact_id) REFERENCES profile_contacts(id) ON DELETE CASCADE,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_interactions_contact_idx ON profile_contact_interactions (contact_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_consent_events (
      id TEXT PRIMARY KEY NOT NULL,
      contact_id TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      action TEXT NOT NULL,
      language_version TEXT NOT NULL,
      source TEXT DEFAULT 'unknown' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (contact_id) REFERENCES profile_contacts(id) ON DELETE CASCADE,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_consent_events_contact_idx ON profile_contact_consent_events (contact_id, channel, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS profile_contact_events (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      source TEXT DEFAULT 'unknown' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS profile_contact_events_profile_idx ON profile_contact_events (profile_id, event_type, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (user_id) REFERENCES taplex_users(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_hash_unique ON password_reset_tokens (token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id, expires_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS auth_attempts (
      key TEXT PRIMARY KEY NOT NULL,
      attempt_count INTEGER DEFAULT 0 NOT NULL,
      window_started_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS magic_link_tokens (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      return_to TEXT DEFAULT '/dashboard' NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS magic_link_tokens_hash_unique ON magic_link_tokens (token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS magic_link_tokens_email_idx ON magic_link_tokens (email, expires_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_batches (
      id TEXT PRIMARY KEY NOT NULL,
      batch_number TEXT NOT NULL,
      supplier TEXT DEFAULT '' NOT NULL,
      purchase_date TEXT,
      chip_type TEXT DEFAULT 'NTAG213' NOT NULL,
      product_type TEXT NOT NULL,
      form_factor TEXT DEFAULT 'tag' NOT NULL,
      color TEXT DEFAULT '' NOT NULL,
      sku TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      notes TEXT DEFAULT '' NOT NULL,
      status TEXT DEFAULT 'active' NOT NULL,
      created_by_email TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_batches_number_unique ON nfc_batches (batch_number)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_batches_created_idx ON nfc_batches (created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_batches_status_idx ON nfc_batches (status, updated_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_units (
      id TEXT PRIMARY KEY NOT NULL,
      batch_id TEXT NOT NULL,
      serial_number TEXT NOT NULL,
      resolver_token TEXT,
      slug_hash TEXT NOT NULL,
      claim_token_hash TEXT,
      claim_token_used_at TEXT,
      claim_token_expires_at TEXT,
      nfc_uid TEXT,
      status TEXT DEFAULT 'inventory' NOT NULL,
      status_before_freeze TEXT,
      owner_user_id TEXT,
      profile_id TEXT,
      sku TEXT DEFAULT '' NOT NULL,
      chip_type TEXT DEFAULT 'NTAG213' NOT NULL,
      product_type TEXT DEFAULT 'NFC Tag' NOT NULL,
      form_factor TEXT DEFAULT 'tag' NOT NULL,
      color TEXT DEFAULT '' NOT NULL,
      experience_type TEXT DEFAULT 'taplex_profile' NOT NULL,
      destination_id TEXT,
      programming_status TEXT DEFAULT 'unprogrammed' NOT NULL,
      writable_status TEXT DEFAULT 'writable' NOT NULL,
      programmed_at TEXT,
      verified_at TEXT,
      installed_at TEXT,
      locked_at TEXT,
      metadata_json TEXT DEFAULT '{}' NOT NULL,
      order_id TEXT,
      purchaser_email TEXT,
      replacement_for_id TEXT,
      replaced_by_id TEXT,
      claimed_at TEXT,
      activated_at TEXT,
      last_tapped_at TEXT,
      tap_count INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES nfc_batches(id) ON UPDATE NO ACTION ON DELETE RESTRICT,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON UPDATE NO ACTION ON DELETE SET NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE SET NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_serial_unique ON nfc_units (serial_number)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_resolver_token_unique ON nfc_units (resolver_token)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_slug_hash_unique ON nfc_units (slug_hash)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_claim_token_hash_unique ON nfc_units (claim_token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_status_idx ON nfc_units (status, updated_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_batch_idx ON nfc_units (batch_id, serial_number)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_owner_idx ON nfc_units (owner_user_id, status)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_destination_idx ON nfc_units (destination_id, status)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_uid_idx ON nfc_units (nfc_uid)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_destinations (
      id TEXT PRIMARY KEY NOT NULL,
      public_token TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      experience_type TEXT NOT NULL,
      internal_path TEXT,
      external_url TEXT,
      active INTEGER DEFAULT 1 NOT NULL,
      configuration_json TEXT DEFAULT '{}' NOT NULL,
      campaign_id TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_destinations_public_token_unique ON nfc_destinations (public_token)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_destinations_owner_idx ON nfc_destinations (owner_user_id, active, updated_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_music_experiences (
      destination_id TEXT PRIMARY KEY NOT NULL,
      artist_name TEXT NOT NULL,
      song_title TEXT NOT NULL,
      cover_artwork_url TEXT,
      audio_url TEXT NOT NULL,
      spotify_url TEXT,
      apple_music_url TEXT,
      youtube_url TEXT,
      soundcloud_url TEXT,
      download_url TEXT,
      download_allowed INTEGER DEFAULT 0 NOT NULL,
      fan_capture_mode TEXT DEFAULT 'email' NOT NULL,
      tip_url TEXT,
      merchandise_url TEXT,
      booking_url TEXT,
      release_status TEXT DEFAULT 'published' NOT NULL,
      scheduled_release_at TEXT,
      active INTEGER DEFAULT 1 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (destination_id) REFERENCES nfc_destinations(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_tap_events (
      id TEXT PRIMARY KEY NOT NULL,
      unit_id TEXT NOT NULL,
      destination_id TEXT,
      event_id TEXT,
      event_minute TEXT NOT NULL,
      primary_dedupe_key TEXT,
      visitor_hash TEXT NOT NULL,
      session_hash TEXT DEFAULT '' NOT NULL,
      ip_hash TEXT DEFAULT '' NOT NULL,
      request_id TEXT DEFAULT '' NOT NULL,
      result_status TEXT DEFAULT 'resolved' NOT NULL,
      referrer_host TEXT DEFAULT '' NOT NULL,
      device_class TEXT DEFAULT 'other' NOT NULL,
      operating_system TEXT DEFAULT 'other' NOT NULL,
      browser TEXT DEFAULT 'other' NOT NULL,
      resolved_destination TEXT DEFAULT '' NOT NULL,
      deduplicated INTEGER DEFAULT 0 NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_tap_events_primary_unique ON nfc_tap_events (primary_dedupe_key)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_tap_events_unit_idx ON nfc_tap_events (unit_id, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_tap_events_destination_idx ON nfc_tap_events (destination_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_conversion_events (
      id TEXT PRIMARY KEY NOT NULL,
      unit_id TEXT NOT NULL,
      destination_id TEXT,
      owner_user_id TEXT,
      campaign_id TEXT,
      event_id TEXT,
      event_type TEXT NOT NULL,
      request_id TEXT NOT NULL,
      visitor_hash TEXT DEFAULT '' NOT NULL,
      session_hash TEXT DEFAULT '' NOT NULL,
      result_status TEXT DEFAULT 'recorded' NOT NULL,
      metadata_json TEXT DEFAULT '{}' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_conversion_events_unit_idx ON nfc_conversion_events (unit_id, event_type, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_conversion_events_destination_idx ON nfc_conversion_events (destination_id, event_type, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_conversion_events_owner_idx ON nfc_conversion_events (owner_user_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_leads (
      id TEXT PRIMARY KEY NOT NULL,
      unit_id TEXT NOT NULL,
      destination_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      contact_value TEXT NOT NULL,
      contact_hash TEXT NOT NULL,
      consent_text TEXT NOT NULL,
      consented_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON UPDATE NO ACTION ON DELETE CASCADE,
      FOREIGN KEY (destination_id) REFERENCES nfc_destinations(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_leads_destination_contact_unique ON nfc_leads (destination_id, channel, contact_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_leads_owner_idx ON nfc_leads (owner_user_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_transfers (
      id TEXT PRIMARY KEY NOT NULL,
      unit_id TEXT NOT NULL,
      initiated_by_email TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      status TEXT DEFAULT 'pending' NOT NULL,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON UPDATE NO ACTION ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_transfers_token_unique ON nfc_transfers (token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_transfers_unit_idx ON nfc_transfers (unit_id, status, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      unit_id TEXT,
      batch_id TEXT,
      actor_email TEXT NOT NULL,
      actor_user_id TEXT,
      actor_role TEXT DEFAULT 'user' NOT NULL,
      action TEXT NOT NULL,
      metadata_json TEXT DEFAULT '{}' NOT NULL,
      request_hash TEXT DEFAULT '' NOT NULL,
      request_id TEXT DEFAULT '' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON UPDATE NO ACTION ON DELETE SET NULL,
      FOREIGN KEY (batch_id) REFERENCES nfc_batches(id) ON UPDATE NO ACTION ON DELETE SET NULL
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_audit_logs_created_idx ON nfc_audit_logs (created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_audit_logs_unit_idx ON nfc_audit_logs (unit_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS store_events (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      product_id TEXT,
      event_type TEXT NOT NULL,
      revenue_cents INTEGER DEFAULT 0 NOT NULL,
      referrer_host TEXT DEFAULT '' NOT NULL,
      device_class TEXT DEFAULT 'other' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (profile_id) REFERENCES profiles(id) ON UPDATE NO ACTION ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON UPDATE NO ACTION ON DELETE SET NULL
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS store_events_profile_idx ON store_events (profile_id, event_type, created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS store_events_product_idx ON store_events (product_id, created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY NOT NULL,
      owner_email TEXT NOT NULL,
      token TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      platform TEXT DEFAULT '' NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      revoked_at TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS experiences (
      id TEXT PRIMARY KEY NOT NULL, owner_user_id TEXT NOT NULL, slug TEXT NOT NULL, title TEXT NOT NULL,
      subtitle TEXT DEFAULT '' NOT NULL, experience_type TEXT DEFAULT 'general' NOT NULL, status TEXT DEFAULT 'draft' NOT NULL,
      hero_image TEXT, logo TEXT, description TEXT DEFAULT '' NOT NULL, theme TEXT DEFAULT 'obsidian' NOT NULL,
      content_json TEXT DEFAULT '{}' NOT NULL, start_date TEXT, end_date TEXT, timezone TEXT DEFAULT 'America/Los_Angeles' NOT NULL,
      published_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS experiences_slug_unique ON experiences (slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS experiences_owner_status_idx ON experiences (owner_user_id, status, updated_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS nfc_schedule_rules (
      id TEXT PRIMARY KEY NOT NULL, unit_id TEXT NOT NULL, name TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL,
      timezone TEXT DEFAULT 'America/Los_Angeles' NOT NULL, destination_type TEXT NOT NULL, destination_url TEXT,
      destination_experience_id TEXT, repeat_type TEXT DEFAULT 'one_time' NOT NULL, priority INTEGER DEFAULT 60 NOT NULL,
      enabled INTEGER DEFAULT 1 NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      FOREIGN KEY (unit_id) REFERENCES nfc_units(id) ON DELETE CASCADE, FOREIGN KEY (destination_experience_id) REFERENCES experiences(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_schedule_rules_unit_time_idx ON nfc_schedule_rules (unit_id, enabled, start_at, end_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS bookable_assets (id TEXT PRIMARY KEY NOT NULL,owner_user_id TEXT NOT NULL,experience_id TEXT,slug TEXT NOT NULL,name TEXT NOT NULL,asset_type TEXT DEFAULT 'equipment' NOT NULL,brand TEXT DEFAULT '' NOT NULL,model TEXT DEFAULT '' NOT NULL,description TEXT DEFAULT '' NOT NULL,photo_url TEXT,capabilities TEXT DEFAULT '' NOT NULL,hourly_rate_cents INTEGER NOT NULL,minimum_minutes INTEGER DEFAULT 60 NOT NULL,maximum_minutes INTEGER DEFAULT 480 NOT NULL,booking_increment_minutes INTEGER DEFAULT 30 NOT NULL,timezone TEXT DEFAULT 'America/Los_Angeles' NOT NULL,rules TEXT DEFAULT '' NOT NULL,instructions TEXT DEFAULT '' NOT NULL,location TEXT DEFAULT '' NOT NULL,status TEXT DEFAULT 'available' NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(owner_user_id) REFERENCES taplex_users(id) ON DELETE CASCADE,FOREIGN KEY(experience_id) REFERENCES experiences(id) ON DELETE SET NULL)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS bookable_assets_slug_unique ON bookable_assets(slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS bookable_assets_owner_idx ON bookable_assets(owner_user_id,status,updated_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS asset_availability_rules (id TEXT PRIMARY KEY NOT NULL,asset_id TEXT NOT NULL,day_of_week INTEGER NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,enabled INTEGER DEFAULT 1 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(asset_id) REFERENCES bookable_assets(id) ON DELETE CASCADE)`),
    db.prepare("CREATE INDEX IF NOT EXISTS asset_availability_asset_day_idx ON asset_availability_rules(asset_id,day_of_week,enabled)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS asset_bookings (id TEXT PRIMARY KEY NOT NULL,asset_id TEXT NOT NULL,customer_name TEXT NOT NULL,customer_email TEXT DEFAULT '' NOT NULL,customer_phone TEXT DEFAULT '' NOT NULL,start_at TEXT NOT NULL,end_at TEXT NOT NULL,duration_minutes INTEGER NOT NULL,amount_cents INTEGER NOT NULL,currency TEXT DEFAULT 'usd' NOT NULL,status TEXT DEFAULT 'held' NOT NULL,hold_expires_at TEXT,stripe_checkout_session_id TEXT,reservation_number TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(asset_id) REFERENCES bookable_assets(id) ON DELETE CASCADE)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS asset_bookings_reservation_unique ON asset_bookings(reservation_number)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS asset_bookings_stripe_session_unique ON asset_bookings(stripe_checkout_session_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS asset_bookings_asset_time_idx ON asset_bookings(asset_id,start_at,end_at,status)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS asset_booking_slots (asset_id TEXT NOT NULL,slot_start TEXT NOT NULL,booking_id TEXT NOT NULL,FOREIGN KEY(asset_id) REFERENCES bookable_assets(id) ON DELETE CASCADE,FOREIGN KEY(booking_id) REFERENCES asset_bookings(id) ON DELETE CASCADE)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS asset_booking_slots_unique ON asset_booking_slots(asset_id,slot_start)"),
    db.prepare("CREATE INDEX IF NOT EXISTS asset_booking_slots_booking_idx ON asset_booking_slots(booking_id)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS stripe_webhook_events (id TEXT PRIMARY KEY NOT NULL,event_type TEXT NOT NULL,processed_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS event_nfc_events (
      id TEXT PRIMARY KEY NOT NULL, event_code TEXT NOT NULL, event_name TEXT NOT NULL, client_name TEXT NOT NULL,
      owner_user_id TEXT, status TEXT DEFAULT 'active' NOT NULL, start_date TEXT, end_date TEXT, default_destination TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS event_nfc_events_code_unique ON event_nfc_events (event_code)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS event_nfc_tags (
      id TEXT PRIMARY KEY NOT NULL, event_id TEXT NOT NULL, event_code TEXT NOT NULL, tag_id TEXT NOT NULL,
      tag_type TEXT NOT NULL, status TEXT DEFAULT 'active' NOT NULL, destination_url TEXT, nfc_uid TEXT,
      tap_count INTEGER DEFAULT 0 NOT NULL, last_tapped_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, FOREIGN KEY (event_id) REFERENCES event_nfc_events(id) ON DELETE CASCADE
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS event_nfc_tags_event_tag_unique ON event_nfc_tags (event_code, tag_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS event_nfc_tags_lookup_idx ON event_nfc_tags (event_code, tag_id)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS event_nfc_taps (
      id TEXT PRIMARY KEY NOT NULL, event_id TEXT NOT NULL, event_code TEXT NOT NULL, tag_id TEXT NOT NULL,
      tag_type TEXT NOT NULL, timestamp TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL, destination TEXT NOT NULL,
      resolved_destination TEXT DEFAULT '' NOT NULL, result_status TEXT DEFAULT 'resolved' NOT NULL,
      request_id TEXT DEFAULT '' NOT NULL, user_agent_category TEXT DEFAULT 'other' NOT NULL,
      operating_system TEXT DEFAULT 'other' NOT NULL, browser TEXT DEFAULT 'other' NOT NULL,
      referrer TEXT DEFAULT '' NOT NULL, visitor_hash TEXT NOT NULL, session_hash TEXT DEFAULT '' NOT NULL,
      ip_hash TEXT DEFAULT '' NOT NULL, dedupe_minute TEXT NOT NULL, primary_dedupe_key TEXT,
      deduplicated INTEGER DEFAULT 0 NOT NULL
    )`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS event_nfc_taps_primary_unique ON event_nfc_taps (primary_dedupe_key)"),
    db.prepare("CREATE INDEX IF NOT EXISTS event_nfc_taps_event_idx ON event_nfc_taps (event_code, timestamp)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_programs (id TEXT PRIMARY KEY NOT NULL,owner_user_id TEXT,slug TEXT NOT NULL,name TEXT NOT NULL,brand_name TEXT NOT NULL,description TEXT DEFAULT '' NOT NULL,logo_key TEXT,cover_key TEXT,visibility TEXT DEFAULT 'public' NOT NULL,status TEXT DEFAULT 'draft' NOT NULL,start_date TEXT,end_date TEXT,renewal_type TEXT DEFAULT 'one_time' NOT NULL,terms TEXT DEFAULT '' NOT NULL,contact_email TEXT DEFAULT '' NOT NULL,colors_json TEXT DEFAULT '{"accent":"#d6ad43","background":"#090909"}' NOT NULL,blocks_json TEXT DEFAULT '[]' NOT NULL,demo_data INTEGER DEFAULT 0 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS membership_programs_slug_unique ON membership_programs (slug)"),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_programs_owner_status_idx ON membership_programs (owner_user_id,status,created_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_tiers (id TEXT PRIMARY KEY NOT NULL,program_id TEXT NOT NULL,name TEXT NOT NULL,description TEXT DEFAULT '' NOT NULL,price_cents INTEGER DEFAULT 0 NOT NULL,billing_type TEXT DEFAULT 'one_time' NOT NULL,physical_product TEXT DEFAULT 'digital' NOT NULL,entries_included INTEGER DEFAULT 0 NOT NULL,vip_eligible INTEGER DEFAULT 0 NOT NULL,guest_passes INTEGER DEFAULT 0 NOT NULL,discount_percent INTEGER DEFAULT 0 NOT NULL,perks_json TEXT DEFAULT '[]' NOT NULL,expiration_days INTEGER,max_members INTEGER,status TEXT DEFAULT 'available' NOT NULL,sort_order INTEGER DEFAULT 0 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(program_id) REFERENCES membership_programs(id) ON DELETE CASCADE)`),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_tiers_program_order_idx ON membership_tiers (program_id,status,sort_order)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS memberships (id TEXT PRIMARY KEY NOT NULL,program_id TEXT NOT NULL,tier_id TEXT NOT NULL,member_user_id TEXT,member_name TEXT NOT NULL,email TEXT DEFAULT '' NOT NULL,phone TEXT DEFAULT '' NOT NULL,status TEXT DEFAULT 'pending' NOT NULL,starts_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,expires_at TEXT,stripe_customer_id TEXT,stripe_subscription_id TEXT,email_consent INTEGER DEFAULT 0 NOT NULL,sms_consent INTEGER DEFAULT 0 NOT NULL,terms_accepted_at TEXT,notes TEXT DEFAULT '' NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(program_id) REFERENCES membership_programs(id) ON DELETE CASCADE,FOREIGN KEY(tier_id) REFERENCES membership_tiers(id),FOREIGN KEY(member_user_id) REFERENCES taplex_users(id) ON DELETE SET NULL)`),
    db.prepare("CREATE INDEX IF NOT EXISTS memberships_program_status_idx ON memberships (program_id,status,expires_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS memberships_email_idx ON memberships (email)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_tags (id TEXT PRIMARY KEY NOT NULL,membership_id TEXT NOT NULL,tag_id TEXT NOT NULL,serial_number TEXT,form_factor TEXT DEFAULT 'band' NOT NULL,status TEXT DEFAULT 'prepared' NOT NULL,current_destination TEXT DEFAULT 'membership_home' NOT NULL,last_tapped_at TEXT,assigned_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(membership_id) REFERENCES memberships(id) ON DELETE CASCADE)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS membership_tags_tag_unique ON membership_tags (tag_id)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS membership_tags_serial_unique ON membership_tags (serial_number)"),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_tags_membership_idx ON membership_tags (membership_id,status)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_event_access (id TEXT PRIMARY KEY NOT NULL,event_id TEXT NOT NULL,program_id TEXT NOT NULL,tier_id TEXT,entry_type TEXT DEFAULT 'general' NOT NULL,max_entries INTEGER DEFAULT 1 NOT NULL,reentry_allowed INTEGER DEFAULT 0 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(event_id) REFERENCES event_nfc_events(id) ON DELETE CASCADE,FOREIGN KEY(program_id) REFERENCES membership_programs(id) ON DELETE CASCADE,FOREIGN KEY(tier_id) REFERENCES membership_tiers(id) ON DELETE CASCADE)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS membership_event_access_unique ON membership_event_access (event_id,program_id,tier_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_event_access_event_idx ON membership_event_access (event_id,program_id)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_checkins (id TEXT PRIMARY KEY NOT NULL,membership_id TEXT NOT NULL,event_id TEXT NOT NULL,tag_id TEXT NOT NULL,result TEXT NOT NULL,reason TEXT DEFAULT '' NOT NULL,entry_type TEXT DEFAULT 'general' NOT NULL,staff_email TEXT,device_id TEXT,checked_in_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(membership_id) REFERENCES memberships(id) ON DELETE CASCADE,FOREIGN KEY(event_id) REFERENCES event_nfc_events(id) ON DELETE CASCADE)`),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_checkins_event_member_idx ON membership_checkins (event_id,membership_id,checked_in_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_checkins_event_result_idx ON membership_checkins (event_id,result,checked_in_at)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS membership_destination_schedules (id TEXT PRIMARY KEY NOT NULL,tag_id TEXT NOT NULL,destination_type TEXT NOT NULL,destination TEXT NOT NULL,start_at TEXT NOT NULL,end_at TEXT,priority INTEGER DEFAULT 0 NOT NULL,enabled INTEGER DEFAULT 1 NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP NOT NULL,FOREIGN KEY(tag_id) REFERENCES membership_tags(id) ON DELETE CASCADE)`),
    db.prepare("CREATE INDEX IF NOT EXISTS membership_destination_schedules_tag_time_idx ON membership_destination_schedules (tag_id,enabled,start_at,end_at)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_token_hash_unique ON push_subscriptions (token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS push_subscriptions_owner_idx ON push_subscriptions (owner_email, revoked_at, updated_at)"),
    db.prepare(`INSERT OR IGNORE INTO profiles
      (id,owner_email,handle,display_name,headline,bio,skin,contact_email,contact_phone,published)
      VALUES ('33333333-3333-4333-8333-333333333333','demo@taplex.local','taplex-demo','B-Hold da General','Artist · Barber · Creator','Building culture through sound, style, and connection.','obsidian','','',1)`),
    db.prepare(`INSERT OR IGNORE INTO profile_links
      (id,profile_id,kind,platform,title,url,active,sort_order)
      VALUES ('44444444-4444-4444-8444-444444444441','33333333-3333-4333-8333-333333333333','social','instagram','Instagram','https://www.instagram.com/bholddageneral/',1,0)`),
    db.prepare(`INSERT OR IGNORE INTO profile_links
      (id,profile_id,kind,platform,title,url,active,sort_order)
      VALUES ('44444444-4444-4444-8444-444444444442','33333333-3333-4333-8333-333333333333','link','music','Latest music','https://www.instagram.com/bholddageneral/',1,0)`),
    db.prepare(`INSERT OR IGNORE INTO profile_links
      (id,profile_id,kind,platform,title,url,active,sort_order)
      VALUES ('44444444-4444-4444-8444-444444444443','33333333-3333-4333-8333-333333333333','link','calendar','Book a cut','https://www.instagram.com/bholddageneral/',1,1)`),
    db.prepare(`INSERT OR IGNORE INTO profile_links
      (id,profile_id,kind,platform,title,url,active,sort_order)
      VALUES ('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','link','video','Watch my story','https://www.instagram.com/bholddageneral/',1,2)`),
  ]);

  await addColumnIfMissing("profile_links", "description", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profile_links", "price_label", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profile_links", "duration_minutes", "INTEGER");
  await addColumnIfMissing("profiles", "plan", "TEXT DEFAULT 'free' NOT NULL");
  await addColumnIfMissing("profiles", "pro_unlocked_at", "TEXT");
  await addColumnIfMissing("profiles", "pro_expires_at", "TEXT");
  await addColumnIfMissing("profiles", "stripe_customer_id", "TEXT");
  await addColumnIfMissing("profiles", "stripe_subscription_id", "TEXT");
  await addColumnIfMissing("profiles", "stripe_connected_account_id", "TEXT");
  await addColumnIfMissing("profiles", "stripe_payouts_status", "TEXT DEFAULT 'not_connected' NOT NULL");
  await addColumnIfMissing("profiles", "pro_source", "TEXT");
  await addColumnIfMissing("profiles", "social_icon_style", "TEXT DEFAULT 'brand' NOT NULL");
  await addColumnIfMissing("profiles", "location_city", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profiles", "location_region", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profiles", "location_country", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profiles", "location_postal_code", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("profiles", "location_latitude", "REAL");
  await addColumnIfMissing("profiles", "location_longitude", "REAL");
  await addColumnIfMissing("profiles", "location_visibility", "TEXT DEFAULT 'city_state' NOT NULL");
  await addColumnIfMissing("profiles", "nearby_discovery", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("taplex_users", "apple_sub", "TEXT");
  await addColumnIfMissing("promo_codes", "duration_days", "INTEGER");
  await addColumnIfMissing("products", "profile_id", "TEXT");
  await addColumnIfMissing("products", "category", "TEXT DEFAULT 'TapLex Gear' NOT NULL");
  await addColumnIfMissing("products", "product_type", "TEXT DEFAULT 'physical' NOT NULL");
  await addColumnIfMissing("products", "variants_json", "TEXT DEFAULT '[]' NOT NULL");
  await addColumnIfMissing("products", "requires_shipping", "INTEGER DEFAULT 1 NOT NULL");
  await addColumnIfMissing("products", "pickup_available", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("products", "taxable", "INTEGER DEFAULT 1 NOT NULL");
  await addColumnIfMissing("products", "nfc_reserve_required", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("products", "archived", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("products", "sort_order", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("nfc_batches", "supplier", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_batches", "purchase_date", "TEXT");
  await addColumnIfMissing("nfc_batches", "chip_type", "TEXT DEFAULT 'NTAG213' NOT NULL");
  await addColumnIfMissing("nfc_batches", "form_factor", "TEXT DEFAULT 'tag' NOT NULL");
  await addColumnIfMissing("nfc_batches", "notes", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_batches", "status", "TEXT DEFAULT 'active' NOT NULL");
  await addColumnIfMissing("nfc_batches", "updated_at", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_units", "resolver_token", "TEXT");
  await addColumnIfMissing("nfc_units", "claim_token_hash", "TEXT");
  await addColumnIfMissing("nfc_units", "claim_token_used_at", "TEXT");
  await addColumnIfMissing("nfc_units", "claim_token_expires_at", "TEXT");
  await addColumnIfMissing("nfc_units", "nfc_uid", "TEXT");
  await addColumnIfMissing("nfc_units", "sku", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_units", "chip_type", "TEXT DEFAULT 'NTAG213' NOT NULL");
  await addColumnIfMissing("nfc_units", "product_type", "TEXT DEFAULT 'NFC Tag' NOT NULL");
  await addColumnIfMissing("nfc_units", "form_factor", "TEXT DEFAULT 'tag' NOT NULL");
  await addColumnIfMissing("nfc_units", "color", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_units", "experience_type", "TEXT DEFAULT 'taplex_profile' NOT NULL");
  await addColumnIfMissing("nfc_units", "destination_id", "TEXT");
  await addColumnIfMissing("nfc_units", "programming_status", "TEXT DEFAULT 'unprogrammed' NOT NULL");
  await addColumnIfMissing("nfc_units", "writable_status", "TEXT DEFAULT 'writable' NOT NULL");
  await addColumnIfMissing("nfc_units", "programmed_at", "TEXT");
  await addColumnIfMissing("nfc_units", "verified_at", "TEXT");
  await addColumnIfMissing("nfc_units", "installed_at", "TEXT");
  await addColumnIfMissing("nfc_units", "locked_at", "TEXT");
  await addColumnIfMissing("nfc_units", "metadata_json", "TEXT DEFAULT '{}' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "destination_id", "TEXT");
  await addColumnIfMissing("nfc_tap_events", "event_id", "TEXT");
  await addColumnIfMissing("nfc_tap_events", "primary_dedupe_key", "TEXT");
  await addColumnIfMissing("nfc_tap_events", "session_hash", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "ip_hash", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "request_id", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "result_status", "TEXT DEFAULT 'resolved' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "operating_system", "TEXT DEFAULT 'other' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "browser", "TEXT DEFAULT 'other' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "resolved_destination", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("nfc_tap_events", "deduplicated", "INTEGER DEFAULT 0 NOT NULL");
  await addColumnIfMissing("nfc_audit_logs", "actor_user_id", "TEXT");
  await addColumnIfMissing("nfc_audit_logs", "actor_role", "TEXT DEFAULT 'user' NOT NULL");
  await addColumnIfMissing("nfc_audit_logs", "request_id", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("event_nfc_events", "owner_user_id", "TEXT");
  await addColumnIfMissing("event_nfc_taps", "resolved_destination", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "result_status", "TEXT DEFAULT 'resolved' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "request_id", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "operating_system", "TEXT DEFAULT 'other' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "browser", "TEXT DEFAULT 'other' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "session_hash", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "ip_hash", "TEXT DEFAULT '' NOT NULL");
  await addColumnIfMissing("event_nfc_taps", "primary_dedupe_key", "TEXT");
  await addColumnIfMissing("event_nfc_taps", "deduplicated", "INTEGER DEFAULT 0 NOT NULL");
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS taplex_users_apple_sub_unique ON taplex_users (apple_sub)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS profiles_nearby_idx ON profiles (nearby_discovery, location_country, location_region, location_city)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS products_profile_store_idx ON products (profile_id, active, archived, sort_order)").run();
  await db.batch([
    db.prepare("UPDATE nfc_batches SET updated_at=created_at WHERE updated_at=''"),
    db.prepare(`UPDATE nfc_units SET
      sku=CASE WHEN sku='' THEN COALESCE((SELECT sku FROM nfc_batches WHERE nfc_batches.id=nfc_units.batch_id),'') ELSE sku END,
      chip_type=CASE WHEN chip_type='' THEN COALESCE((SELECT chip_type FROM nfc_batches WHERE nfc_batches.id=nfc_units.batch_id),'NTAG213') ELSE chip_type END,
      product_type=CASE WHEN product_type='' OR product_type='NFC Tag' THEN COALESCE((SELECT product_type FROM nfc_batches WHERE nfc_batches.id=nfc_units.batch_id),product_type) ELSE product_type END,
      form_factor=CASE WHEN form_factor='' THEN COALESCE((SELECT form_factor FROM nfc_batches WHERE nfc_batches.id=nfc_units.batch_id),'tag') ELSE form_factor END,
      color=CASE WHEN color='' THEN COALESCE((SELECT color FROM nfc_batches WHERE nfc_batches.id=nfc_units.batch_id),'') ELSE color END`),
    db.prepare("UPDATE nfc_tap_events SET primary_dedupe_key='legacy:' || id WHERE primary_dedupe_key IS NULL"),
    db.prepare("UPDATE event_nfc_taps SET primary_dedupe_key='legacy:' || id WHERE primary_dedupe_key IS NULL"),
    db.prepare("DROP INDEX IF EXISTS nfc_tap_events_dedupe_unique"),
    db.prepare("DROP INDEX IF EXISTS event_nfc_taps_dedupe_unique"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_tap_events_primary_unique ON nfc_tap_events (primary_dedupe_key)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_tap_events_destination_idx ON nfc_tap_events (destination_id, created_at)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS event_nfc_taps_primary_unique ON event_nfc_taps (primary_dedupe_key)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_resolver_token_unique ON nfc_units (resolver_token)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS nfc_units_claim_token_hash_unique ON nfc_units (claim_token_hash)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_destination_idx ON nfc_units (destination_id, status)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_units_uid_idx ON nfc_units (nfc_uid)"),
    db.prepare("CREATE INDEX IF NOT EXISTS nfc_batches_status_idx ON nfc_batches (status, updated_at)"),
  ]);
  await applyOfficialWristbandCatalog();
  await enableFlagshipStoreProfile();
  await repairProfileFromRuntimeConfig();
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO promo_codes
      (code,description,max_redemptions,redemption_count,active,duration_days)
      VALUES ('FIRSTTAP100','TapLex Founder Pro — lifetime access for the first 100 members',100,0,1,NULL)`),
    db.prepare(`INSERT OR IGNORE INTO promo_codes
      (code,description,max_redemptions,redemption_count,active,duration_days)
      VALUES ('TAPLEX1YEAR','TapLex Pro — one year of access',100,0,1,365)`),
  ]);
  await db.prepare("INSERT OR IGNORE INTO app_migrations (id) VALUES (?)").bind(SCHEMA_VERSION).run();
}

async function repairProfileFromRuntimeConfig() {
  const ownerEmail = runtimeEnv.PROFILE_REPAIR_EMAIL?.trim().toLowerCase() ?? "";
  const desiredHandle = runtimeEnv.PROFILE_REPAIR_HANDLE?.trim().toLowerCase() ?? "";
  const displayName = runtimeEnv.PROFILE_REPAIR_DISPLAY_NAME?.trim() || "TapLex Profile";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return;
  if (!/^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])?$/.test(desiredHandle)) return;

  const db = requireDatabase();
  const migrationId = `2026-07-29-profile-recovery-${desiredHandle}-v1`;
  const applied = await db.prepare("SELECT id FROM app_migrations WHERE id=? LIMIT 1")
    .bind(migrationId)
    .first<{ id: string }>();
  if (applied) return;

  const existing = await db.prepare("SELECT id FROM profiles WHERE owner_email=? LIMIT 1")
    .bind(ownerEmail)
    .first<{ id: string }>();
  const conflict = await db.prepare("SELECT id FROM profiles WHERE handle=? LIMIT 1")
    .bind(desiredHandle)
    .first<{ id: string }>();
  if (conflict && conflict.id !== existing?.id) {
    console.error(`TapLex profile recovery could not claim @${desiredHandle}: handle is already assigned.`);
    return;
  }

  const profileId = existing?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = existing
    ? [
        db.prepare("UPDATE profiles SET handle=?,published=1,updated_at=? WHERE id=?")
          .bind(desiredHandle, now, profileId),
      ]
    : [
        db.prepare(`INSERT INTO profiles
          (id,owner_email,handle,display_name,headline,bio,skin,contact_email,contact_phone,published,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`)
          .bind(profileId, ownerEmail, desiredHandle, displayName, "", "", "obsidian", "", "", now, now),
      ];
  statements.push(db.prepare("INSERT OR IGNORE INTO app_migrations (id) VALUES (?)").bind(migrationId));
  await db.batch(statements);
}

async function enableFlagshipStoreProfile() {
  const db = requireDatabase();
  const ownerEmail = "bjholden13@gmail.com";
  const fallbackId = "33333333-3333-4333-8333-b00000000001";
  let flagship = await db.prepare("SELECT id FROM profiles WHERE handle='bholddageneral' LIMIT 1").first<{ id: string }>();

  if (!flagship) {
    const ownerProfile = await db.prepare("SELECT id FROM profiles WHERE owner_email=? LIMIT 1").bind(ownerEmail).first<{ id: string }>();
    if (ownerProfile) {
      await db.prepare(`UPDATE profiles SET
        handle='bholddageneral',
        display_name=CASE WHEN TRIM(display_name)='' THEN 'B-Hold da General' ELSE display_name END,
        skin='obsidian',
        updated_at=CURRENT_TIMESTAMP
        WHERE id=?`).bind(ownerProfile.id).run();
      flagship = ownerProfile;
    } else {
      await db.prepare(`INSERT INTO profiles
        (id,owner_email,handle,display_name,headline,bio,skin,contact_email,contact_phone,published,plan,pro_unlocked_at,pro_source)
        VALUES (?,?,?,?,?,?,?,?,?,1,'pro',CURRENT_TIMESTAMP,'platform_owner')`)
        .bind(fallbackId, ownerEmail, "bholddageneral", "B-Hold da General", "Artist · Barber · Creator · Founder of TapLex", "Positive hip-hop, barbering, content, community impact, and premium NFC networking in one TapLex.", "obsidian", "", "")
        .run();
      flagship = { id: fallbackId };
    }
  }

  await db.batch([
    db.prepare(`UPDATE profiles SET
      plan='pro',pro_unlocked_at=COALESCE(pro_unlocked_at,CURRENT_TIMESTAMP),
      pro_expires_at=NULL,pro_source='platform_owner',published=1,updated_at=CURRENT_TIMESTAMP
      WHERE id=?`).bind(flagship.id),
    db.prepare(`UPDATE products SET
      profile_id=?,category='NFC Wristbands',product_type='physical',
      variants_json=CASE
        WHEN slug LIKE '%-black' THEN '["Black"]'
        WHEN slug LIKE '%-blue' THEN '["Blue"]'
        WHEN slug LIKE '%-gray' THEN '["Gray"]'
        WHEN slug LIKE '%-pink' THEN '["Pink"]'
        WHEN slug LIKE '%-purple' THEN '["Purple"]'
        ELSE variants_json END,
      requires_shipping=1,taxable=1,nfc_reserve_required=1,archived=0,updated_at=CURRENT_TIMESTAMP
      WHERE slug LIKE 'taplex-nfc-wristband-%'`).bind(flagship.id),
  ]);
}

async function applyOfficialWristbandCatalog() {
  const db = requireDatabase();
  const migrationId = "2026-07-21-official-wristband-colors-v1";
  const applied = await db.prepare("SELECT id FROM app_migrations WHERE id = ? LIMIT 1").bind(migrationId).all<{ id: string }>();
  if ((applied.results ?? []).length > 0) return;

  const description = (color: string) => `Official ${color} TapLex waterproof silicone NFC wristband. Tap to share your permanent digital profile, with a printed QR backup and activation support included.`;
  await db.batch([
    officialWristbandStatement(db, "7d5177a8-6f10-4aa9-8c25-5f4f4c1a0101", "Black", description("black"), "taplex-wristband-black.webp"),
    officialWristbandStatement(db, "7d5177a8-6f10-4aa9-8c25-5f4f4c1a0102", "Blue", description("blue"), "taplex-wristband-blue.webp"),
    officialWristbandStatement(db, "7d5177a8-6f10-4aa9-8c25-5f4f4c1a0103", "Gray", description("gray"), "taplex-wristband-gray.webp"),
    officialWristbandStatement(db, "7d5177a8-6f10-4aa9-8c25-5f4f4c1a0104", "Pink", description("pink"), "taplex-wristband-pink.webp"),
    officialWristbandStatement(db, "7d5177a8-6f10-4aa9-8c25-5f4f4c1a0105", "Purple", description("purple"), "taplex-wristband-purple.webp"),
    db.prepare("UPDATE products SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)").bind(
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ),
    db.prepare("INSERT OR IGNORE INTO app_migrations (id) VALUES (?)").bind(migrationId),
  ]);
}

function officialWristbandStatement(
  db: ReturnType<typeof requireDatabase>,
  id: string,
  color: string,
  description: string,
  imageFilename: string,
) {
  return db.prepare(`INSERT OR IGNORE INTO products
    (id,name,slug,description,price_cents,currency,inventory,track_inventory,active,image_key,image_alt)
    VALUES (?,?,?,?,5000,'usd',0,0,1,?,?)`).bind(
    id,
    `TapLex NFC Wristband — ${color}`,
    `taplex-nfc-wristband-${color.toLowerCase()}`,
    description,
    `static:${imageFilename}`,
    `${color} TapLex waterproof silicone NFC wristband with QR code`,
  );
}

async function addColumnIfMissing(table: string, column: string, definition: string) {
  const db = requireDatabase();
  const fields = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  if ((fields.results ?? []).some((field) => field.name === column)) return;
  await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
}
