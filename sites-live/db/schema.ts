import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const products = sqliteTable("products", {
  id: text("id").primaryKey(),
  storeScope: text("store_scope").notNull().default("unassigned"),
  profileId: text("profile_id"),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default("TapLex Gear"),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("usd"),
  inventory: integer("inventory").notNull().default(0),
  trackInventory: integer("track_inventory", { mode: "boolean" }).notNull().default(false),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  imageKey: text("image_key"),
  imageAlt: text("image_alt").notNull().default(""),
  productType: text("product_type").notNull().default("physical"),
  variantsJson: text("variants_json").notNull().default("[]"),
  requiresShipping: integer("requires_shipping", { mode: "boolean" }).notNull().default(true),
  pickupAvailable: integer("pickup_available", { mode: "boolean" }).notNull().default(false),
  taxable: integer("taxable", { mode: "boolean" }).notNull().default(true),
  nfcReserveRequired: integer("nfc_reserve_required", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("products_slug_unique").on(table.slug),
  index("products_active_idx").on(table.active, table.createdAt),
  index("products_profile_store_idx").on(table.profileId, table.active, table.archived, table.sortOrder),
]);

export const productImages = sqliteTable("product_images", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  imageKey: text("image_key").notNull(),
  altText: text("alt_text").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("product_images_product_order_idx").on(table.productId, table.sortOrder)]);

export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  checkoutSessionId: text("checkout_session_id").notNull(),
  status: text("status").notNull(),
  amountTotal: integer("amount_total").notNull().default(0),
  currency: text("currency").notNull().default("usd"),
  customerEmail: text("customer_email"),
  cartJson: text("cart_json").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("orders_checkout_session_unique").on(table.checkoutSessionId),
  index("orders_created_at_idx").on(table.createdAt),
]);

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  ownerEmail: text("owner_email").notNull(),
  handle: text("handle").notNull(),
  displayName: text("display_name").notNull(),
  headline: text("headline").notNull().default(""),
  bio: text("bio").notNull().default(""),
  skin: text("skin").notNull().default("obsidian"),
  socialIconStyle: text("social_icon_style").notNull().default("brand"),
  avatarKey: text("avatar_key"),
  contactEmail: text("contact_email").notNull().default(""),
  contactPhone: text("contact_phone").notNull().default(""),
  published: integer("published", { mode: "boolean" }).notNull().default(false),
  plan: text("plan").notNull().default("free"),
  proUnlockedAt: text("pro_unlocked_at"),
  stripeConnectedAccountId: text("stripe_connected_account_id"),
  stripePayoutsStatus: text("stripe_payouts_status").notNull().default("not_connected"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("profiles_owner_email_unique").on(table.ownerEmail),
  uniqueIndex("profiles_handle_unique").on(table.handle),
  index("profiles_published_idx").on(table.published, table.handle),
]);

export const storeEvents = sqliteTable("store_events", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  productId: text("product_id"),
  eventType: text("event_type").notNull(),
  revenueCents: integer("revenue_cents").notNull().default(0),
  referrerHost: text("referrer_host").notNull().default(""),
  deviceClass: text("device_class").notNull().default("other"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("store_events_profile_idx").on(table.profileId, table.eventType, table.createdAt),
  index("store_events_product_idx").on(table.productId, table.createdAt),
]);

export const profileLinks = sqliteTable("profile_links", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("link"),
  platform: text("platform").notNull().default("website"),
  title: text("title").notNull(),
  url: text("url").notNull(),
  description: text("description").notNull().default(""),
  priceLabel: text("price_label").notNull().default(""),
  durationMinutes: integer("duration_minutes"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("profile_links_profile_order_idx").on(table.profileId, table.kind, table.sortOrder),
]);

export const profileGalleryItems = sqliteTable("profile_gallery_items", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  imageKey: text("image_key").notNull(),
  caption: text("caption").notNull().default(""),
  altText: text("alt_text").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("profile_gallery_profile_order_idx").on(table.profileId, table.sortOrder)]);

export const promoCodes = sqliteTable("promo_codes", {
  code: text("code").primaryKey(),
  description: text("description").notNull().default(""),
  maxRedemptions: integer("max_redemptions").notNull(),
  redemptionCount: integer("redemption_count").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const promoRedemptions = sqliteTable("promo_redemptions", {
  id: text("id").primaryKey(),
  code: text("code").notNull().references(() => promoCodes.code),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  redeemedAt: text("redeemed_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("promo_redemptions_profile_unique").on(table.profileId),
  index("promo_redemptions_code_idx").on(table.code, table.redeemedAt),
]);

export const profileBookings = sqliteTable("profile_bookings", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  serviceLinkId: text("service_link_id").notNull(),
  serviceTitle: text("service_title").notNull(),
  requestedDate: text("requested_date").notNull(),
  requestedTime: text("requested_time").notNull(),
  customerName: text("customer_name").notNull(),
  customerEmail: text("customer_email").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("pending"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("profile_bookings_profile_date_idx").on(table.profileId, table.requestedDate, table.requestedTime),
  index("profile_bookings_status_idx").on(table.profileId, table.status, table.createdAt),
]);

export const bookingEmailNotifications = sqliteTable("booking_email_notifications", {
  bookingId: text("booking_id").primaryKey().references(() => profileBookings.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const taplexUsers = sqliteTable("taplex_users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash"),
  passwordSalt: text("password_salt"),
  googleSub: text("google_sub"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("taplex_users_email_unique").on(table.email),
  uniqueIndex("taplex_users_google_sub_unique").on(table.googleSub),
]);

export const taplexSessions = sqliteTable("taplex_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("taplex_sessions_user_idx").on(table.userId, table.expiresAt)]);

export const connections = sqliteTable("connections", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  connectedProfileId: text("connected_profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  note: text("note").notNull().default(""),
  metAt: text("met_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("connections_owner_profile_unique").on(table.ownerUserId, table.connectedProfileId),
  index("connections_owner_met_idx").on(table.ownerUserId, table.metAt),
]);

export const profileContactSettings = sqliteTable("profile_contact_settings", {
  profileId: text("profile_id").primaryKey().references(() => profiles.id, { onDelete: "cascade" }),
  ownerUserId: text("owner_user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  title: text("title").notNull().default("Join My Phone/Email List"),
  description: text("description").notNull().default("Share your contact details so we can stay connected."),
  showLastName: integer("show_last_name", { mode: "boolean" }).notNull().default(true),
  showHowWeMet: integer("show_how_we_met", { mode: "boolean" }).notNull().default(true),
  showMessage: integer("show_message", { mode: "boolean" }).notNull().default(true),
  showEmailConsent: integer("show_email_consent", { mode: "boolean" }).notNull().default(true),
  showSmsConsent: integer("show_sms_consent", { mode: "boolean" }).notNull().default(true),
  digestFrequency: text("digest_frequency").notNull().default("off"),
  lastDigestAt: text("last_digest_at"),
  consentLanguageVersion: text("consent_language_version").notNull().default("2026-08-28-v1"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("profile_contact_settings_owner_idx").on(table.ownerUserId)]);

export const profileContacts = sqliteTable("profile_contacts", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  ownerUserId: text("owner_user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull().default(""),
  normalizedEmail: text("normalized_email").notNull().default(""),
  normalizedPhone: text("normalized_phone").notNull().default(""),
  socialPlatform: text("social_platform").notNull().default(""),
  socialHandle: text("social_handle").notNull().default(""),
  howWeMet: text("how_we_met").notNull().default(""),
  message: text("message").notNull().default(""),
  ownerNotes: text("owner_notes").notNull().default(""),
  emailConsent: integer("email_consent", { mode: "boolean" }).notNull().default(false),
  emailConsentTimestamp: text("email_consent_timestamp"),
  smsConsent: integer("sms_consent", { mode: "boolean" }).notNull().default(false),
  smsConsentTimestamp: text("sms_consent_timestamp"),
  emailUnsubscribedAt: text("email_unsubscribed_at"),
  smsUnsubscribedAt: text("sms_unsubscribed_at"),
  consentLanguageVersion: text("consent_language_version").notNull(),
  source: text("source").notNull().default("unknown"),
  latestInteractionAt: text("latest_interaction_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("profile_contacts_profile_created_idx").on(table.profileId, table.createdAt),
  index("profile_contacts_owner_created_idx").on(table.ownerUserId, table.createdAt),
  uniqueIndex("profile_contacts_profile_email_unique").on(table.profileId, table.normalizedEmail).where(sql`${table.normalizedEmail} <> ''`),
  uniqueIndex("profile_contacts_profile_phone_unique").on(table.profileId, table.normalizedPhone).where(sql`${table.normalizedPhone} <> ''`),
]);

export const profileContactInteractions = sqliteTable("profile_contact_interactions", {
  id: text("id").primaryKey(),
  contactId: text("contact_id").notNull().references(() => profileContacts.id, { onDelete: "cascade" }),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  source: text("source").notNull().default("unknown"),
  howWeMet: text("how_we_met").notNull().default(""),
  message: text("message").notNull().default(""),
  emailConsentObserved: integer("email_consent_observed", { mode: "boolean" }).notNull().default(false),
  smsConsentObserved: integer("sms_consent_observed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("profile_contact_interactions_contact_idx").on(table.contactId, table.createdAt)]);

export const profileContactConsentEvents = sqliteTable("profile_contact_consent_events", {
  id: text("id").primaryKey(),
  contactId: text("contact_id").notNull().references(() => profileContacts.id, { onDelete: "cascade" }),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  action: text("action").notNull(),
  languageVersion: text("language_version").notNull(),
  source: text("source").notNull().default("unknown"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("profile_contact_consent_events_contact_idx").on(table.contactId, table.channel, table.createdAt)]);

export const profileContactEvents = sqliteTable("profile_contact_events", {
  id: text("id").primaryKey(),
  profileId: text("profile_id").notNull().references(() => profiles.id, { onDelete: "cascade" }),
  eventType: text("event_type").notNull(),
  source: text("source").notNull().default("unknown"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("profile_contact_events_profile_idx").on(table.profileId, table.eventType, table.createdAt)]);

export const passwordResetTokens = sqliteTable("password_reset_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("password_reset_tokens_hash_unique").on(table.tokenHash),
  index("password_reset_tokens_user_idx").on(table.userId, table.expiresAt),
]);

export const authAttempts = sqliteTable("auth_attempts", {
  key: text("key").primaryKey(),
  attemptCount: integer("attempt_count").notNull().default(0),
  windowStartedAt: text("window_started_at").notNull(),
});

// General TapLex NFC inventory. These tables intentionally extend the
// original tap-to-claim model instead of introducing a second resolver system.
export const nfcBatches = sqliteTable("nfc_batches", {
  id: text("id").primaryKey(),
  batchPurpose: text("batch_purpose").notNull().default("profile"),
  securityMode: text("security_mode").notNull().default("STANDARD"),
  batchNumber: text("batch_number").notNull(),
  supplier: text("supplier").notNull().default(""),
  purchaseDate: text("purchase_date"),
  chipType: text("chip_type").notNull().default("NTAG213"),
  productType: text("product_type").notNull(),
  formFactor: text("form_factor").notNull().default("tag"),
  color: text("color").notNull().default(""),
  quantity: integer("quantity").notNull(),
  sku: text("sku").notNull(),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdByEmail: text("created_by_email").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_batches_number_unique").on(table.batchNumber),
  index("nfc_batches_created_idx").on(table.createdAt),
  index("nfc_batches_status_idx").on(table.status, table.updatedAt),
]);

export const nfcDestinations = sqliteTable("nfc_destinations", {
  id: text("id").primaryKey(),
  publicToken: text("public_token").notNull(),
  ownerUserId: text("owner_user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  experienceType: text("experience_type").notNull(),
  internalPath: text("internal_path"),
  externalUrl: text("external_url"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  configurationJson: text("configuration_json").notNull().default("{}"),
  campaignId: text("campaign_id"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_destinations_public_token_unique").on(table.publicToken),
  index("nfc_destinations_owner_idx").on(table.ownerUserId, table.active, table.updatedAt),
]);

export const experiences = sqliteTable("experiences", {
  visibility: text("visibility").notNull().default("public"),
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().references(() => taplexUsers.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  subtitle: text("subtitle").notNull().default(""),
  experienceType: text("experience_type").notNull().default("general"),
  status: text("status").notNull().default("draft"),
  heroImage: text("hero_image"),
  logo: text("logo"),
  description: text("description").notNull().default(""),
  theme: text("theme").notNull().default("obsidian"),
  contentJson: text("content_json").notNull().default("{}"),
  startDate: text("start_date"),
  endDate: text("end_date"),
  timezone: text("timezone").notNull().default("America/Los_Angeles"),
  publishedAt: text("published_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("experiences_slug_unique").on(table.slug),
  index("experiences_owner_status_idx").on(table.ownerUserId, table.status, table.updatedAt),
]);

export const nfcUnits = sqliteTable("nfc_units", {
  id: text("id").primaryKey(),
  batchId: text("batch_id").notNull().references(() => nfcBatches.id, { onDelete: "restrict" }),
  securePreviousConfig: text("secure_previous_config"),
  securePublicId: text("secure_public_id"),
  secureUidHex: text("secure_uid_hex"),
  secureKeyState: text("secure_key_state"),
  secureSdmMode: text("secure_sdm_mode"),
  secureDestinationKind: text("secure_destination_kind"),
  secureVerifiedTapCount: integer("secure_verified_tap_count").notNull().default(0),
  secureReplayCount: integer("secure_replay_count").notNull().default(0),
  secureInvalidCount: integer("secure_invalid_count").notNull().default(0),
  securityMode: text("security_mode").notNull().default("STANDARD"),
  securityStatus: text("security_status").notNull().default("NOT_CONFIGURED"),
  securityProfileId: text("security_profile_id"),
  securityKeyVersion: integer("security_key_version"),
  securityKeyReference: text("security_key_reference"),
  chipUidEncrypted: text("chip_uid_encrypted"),
  chipUidHash: text("chip_uid_hash"),
  lastVerifiedCounter: integer("last_verified_counter"),
  lastVerifiedAt: text("last_verified_at"),
  lastAuthEventId: text("last_auth_event_id"),
  provisionedAt: text("provisioned_at"),
  revokedAt: text("revoked_at"),
  serialNumber: text("serial_number").notNull(),
  resolverToken: text("resolver_token"),
  slugHash: text("slug_hash").notNull(),
  claimTokenHash: text("claim_token_hash"),
  claimTokenUsedAt: text("claim_token_used_at"),
  claimTokenExpiresAt: text("claim_token_expires_at"),
  nfcUid: text("nfc_uid"),
  ownerUserId: text("owner_user_id").references(() => taplexUsers.id, { onDelete: "set null" }),
  profileId: text("profile_id").references(() => profiles.id, { onDelete: "set null" }),
  sku: text("sku").notNull().default(""),
  chipType: text("chip_type").notNull().default("NTAG213"),
  productType: text("product_type").notNull().default("NFC Tag"),
  formFactor: text("form_factor").notNull().default("tag"),
  color: text("color").notNull().default(""),
  status: text("status").notNull().default("inventory"),
  statusBeforeFreeze: text("status_before_freeze"),
  experienceType: text("experience_type").notNull().default("taplex_profile"),
  destinationId: text("destination_id").references(() => nfcDestinations.id, { onDelete: "set null" }),
  programmingStatus: text("programming_status").notNull().default("unprogrammed"),
  writableStatus: text("writable_status").notNull().default("writable"),
  programmedAt: text("programmed_at"),
  verifiedAt: text("verified_at"),
  installedAt: text("installed_at"),
  lockedAt: text("locked_at"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  orderId: text("order_id"),
  purchaserEmail: text("purchaser_email"),
  replacementForId: text("replacement_for_id"),
  replacedById: text("replaced_by_id"),
  claimedAt: text("claimed_at"),
  activatedAt: text("activated_at"),
  lastTappedAt: text("last_tapped_at"),
  tapCount: integer("tap_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_units_secure_public_id_unique").on(table.securePublicId),
  uniqueIndex("nfc_units_secure_uid_unique").on(table.secureUidHex),
  uniqueIndex("nfc_units_serial_unique").on(table.serialNumber),
  uniqueIndex("nfc_units_resolver_token_unique").on(table.resolverToken),
  uniqueIndex("nfc_units_slug_hash_unique").on(table.slugHash),
  uniqueIndex("nfc_units_claim_token_hash_unique").on(table.claimTokenHash),
  index("nfc_units_status_idx").on(table.status, table.updatedAt),
  index("nfc_units_batch_idx").on(table.batchId, table.serialNumber),
  index("nfc_units_owner_idx").on(table.ownerUserId, table.status),
  index("nfc_units_destination_idx").on(table.destinationId, table.status),
  index("nfc_units_uid_idx").on(table.nfcUid),
]);

export const nfcScheduleRules = sqliteTable("nfc_schedule_rules", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").notNull().references(() => nfcUnits.id, { onDelete: "cascade" }),
  name: text("name").notNull(), startAt: text("start_at").notNull(), endAt: text("end_at").notNull(),
  timezone: text("timezone").notNull().default("America/Los_Angeles"), destinationType: text("destination_type").notNull(),
  destinationUrl: text("destination_url"), destinationExperienceId: text("destination_experience_id").references(() => experiences.id, { onDelete: "cascade" }),
  repeatType: text("repeat_type").notNull().default("one_time"), priority: integer("priority").notNull().default(60),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("nfc_schedule_rules_unit_time_idx").on(table.unitId, table.enabled, table.startAt, table.endAt)]);

export const bookableAssets = sqliteTable("bookable_assets", {
  id:text("id").primaryKey(), ownerUserId:text("owner_user_id").notNull().references(()=>taplexUsers.id,{onDelete:"cascade"}),
  experienceId:text("experience_id").references(()=>experiences.id,{onDelete:"set null"}), slug:text("slug").notNull(), name:text("name").notNull(),
  assetType:text("asset_type").notNull().default("equipment"), brand:text("brand").notNull().default(""), model:text("model").notNull().default(""),
  description:text("description").notNull().default(""), photoUrl:text("photo_url"), capabilities:text("capabilities").notNull().default(""),
  hourlyRateCents:integer("hourly_rate_cents").notNull(), minimumMinutes:integer("minimum_minutes").notNull().default(60), maximumMinutes:integer("maximum_minutes").notNull().default(480),
  bookingIncrementMinutes:integer("booking_increment_minutes").notNull().default(30), timezone:text("timezone").notNull().default("America/Los_Angeles"),
  rules:text("rules").notNull().default(""), instructions:text("instructions").notNull().default(""), location:text("location").notNull().default(""),
  status:text("status").notNull().default("available"), createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt:text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
},t=>[uniqueIndex("bookable_assets_slug_unique").on(t.slug),index("bookable_assets_owner_idx").on(t.ownerUserId,t.status,t.updatedAt)]);

export const assetAvailabilityRules=sqliteTable("asset_availability_rules",{id:text("id").primaryKey(),assetId:text("asset_id").notNull().references(()=>bookableAssets.id,{onDelete:"cascade"}),dayOfWeek:integer("day_of_week").notNull(),startTime:text("start_time").notNull(),endTime:text("end_time").notNull(),enabled:integer("enabled",{mode:"boolean"}).notNull().default(true),createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`)},t=>[index("asset_availability_asset_day_idx").on(t.assetId,t.dayOfWeek,t.enabled)]);
export const assetBookings=sqliteTable("asset_bookings",{id:text("id").primaryKey(),assetId:text("asset_id").notNull().references(()=>bookableAssets.id,{onDelete:"cascade"}),customerName:text("customer_name").notNull(),customerEmail:text("customer_email").notNull().default(""),customerPhone:text("customer_phone").notNull().default(""),startAt:text("start_at").notNull(),endAt:text("end_at").notNull(),durationMinutes:integer("duration_minutes").notNull(),amountCents:integer("amount_cents").notNull(),currency:text("currency").notNull().default("usd"),status:text("status").notNull().default("held"),holdExpiresAt:text("hold_expires_at"),stripeCheckoutSessionId:text("stripe_checkout_session_id"),reservationNumber:text("reservation_number").notNull(),createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),updatedAt:text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`)},t=>[uniqueIndex("asset_bookings_reservation_unique").on(t.reservationNumber),uniqueIndex("asset_bookings_stripe_session_unique").on(t.stripeCheckoutSessionId),index("asset_bookings_asset_time_idx").on(t.assetId,t.startAt,t.endAt,t.status)]);
export const assetBookingSlots=sqliteTable("asset_booking_slots",{assetId:text("asset_id").notNull().references(()=>bookableAssets.id,{onDelete:"cascade"}),slotStart:text("slot_start").notNull(),bookingId:text("booking_id").notNull().references(()=>assetBookings.id,{onDelete:"cascade"})},t=>[uniqueIndex("asset_booking_slots_unique").on(t.assetId,t.slotStart),index("asset_booking_slots_booking_idx").on(t.bookingId)]);
export const stripeWebhookEvents=sqliteTable("stripe_webhook_events",{id:text("id").primaryKey(),eventType:text("event_type").notNull(),processedAt:text("processed_at").notNull().default(sql`CURRENT_TIMESTAMP`)});

export const nfcMusicExperiences = sqliteTable("nfc_music_experiences", {
  destinationId: text("destination_id").primaryKey().references(() => nfcDestinations.id, { onDelete: "cascade" }),
  artistName: text("artist_name").notNull(),
  songTitle: text("song_title").notNull(),
  coverArtworkUrl: text("cover_artwork_url"),
  audioUrl: text("audio_url").notNull(),
  spotifyUrl: text("spotify_url"),
  appleMusicUrl: text("apple_music_url"),
  youtubeUrl: text("youtube_url"),
  soundcloudUrl: text("soundcloud_url"),
  downloadUrl: text("download_url"),
  downloadAllowed: integer("download_allowed", { mode: "boolean" }).notNull().default(false),
  fanCaptureMode: text("fan_capture_mode").notNull().default("email"),
  tipUrl: text("tip_url"),
  merchandiseUrl: text("merchandise_url"),
  bookingUrl: text("booking_url"),
  releaseStatus: text("release_status").notNull().default("published"),
  scheduledReleaseAt: text("scheduled_release_at"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const nfcTapEvents = sqliteTable("nfc_tap_events", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").notNull().references(() => nfcUnits.id, { onDelete: "cascade" }),
  destinationId: text("destination_id"),
  eventId: text("event_id"),
  eventMinute: text("event_minute").notNull(),
  primaryDedupeKey: text("primary_dedupe_key"),
  visitorHash: text("visitor_hash").notNull(),
  sessionHash: text("session_hash").notNull().default(""),
  ipHash: text("ip_hash").notNull().default(""),
  requestId: text("request_id").notNull().default(""),
  resultStatus: text("result_status").notNull().default("resolved"),
  referrerHost: text("referrer_host").notNull().default(""),
  deviceClass: text("device_class").notNull().default("other"),
  operatingSystem: text("operating_system").notNull().default("other"),
  browser: text("browser").notNull().default("other"),
  resolvedDestination: text("resolved_destination").notNull().default(""),
  deduplicated: integer("deduplicated", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_tap_events_primary_unique").on(table.primaryDedupeKey),
  index("nfc_tap_events_unit_idx").on(table.unitId, table.createdAt),
  index("nfc_tap_events_destination_idx").on(table.destinationId, table.createdAt),
]);

export const nfcConversionEvents = sqliteTable("nfc_conversion_events", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").notNull().references(() => nfcUnits.id, { onDelete: "cascade" }),
  destinationId: text("destination_id"),
  ownerUserId: text("owner_user_id"),
  campaignId: text("campaign_id"),
  eventId: text("event_id"),
  eventType: text("event_type").notNull(),
  requestId: text("request_id").notNull(),
  visitorHash: text("visitor_hash").notNull().default(""),
  sessionHash: text("session_hash").notNull().default(""),
  resultStatus: text("result_status").notNull().default("recorded"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("nfc_conversion_events_unit_idx").on(table.unitId, table.eventType, table.createdAt),
  index("nfc_conversion_events_destination_idx").on(table.destinationId, table.eventType, table.createdAt),
  index("nfc_conversion_events_owner_idx").on(table.ownerUserId, table.createdAt),
]);

export const nfcLeads = sqliteTable("nfc_leads", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").notNull().references(() => nfcUnits.id, { onDelete: "cascade" }),
  destinationId: text("destination_id").notNull().references(() => nfcDestinations.id, { onDelete: "cascade" }),
  ownerUserId: text("owner_user_id").notNull(),
  channel: text("channel").notNull(),
  contactValue: text("contact_value").notNull(),
  contactHash: text("contact_hash").notNull(),
  consentText: text("consent_text").notNull(),
  consentedAt: text("consented_at").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_leads_destination_contact_unique").on(table.destinationId, table.channel, table.contactHash),
  index("nfc_leads_owner_idx").on(table.ownerUserId, table.createdAt),
]);

export const nfcTransfers = sqliteTable("nfc_transfers", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").notNull().references(() => nfcUnits.id, { onDelete: "cascade" }),
  initiatedByEmail: text("initiated_by_email").notNull(),
  recipientEmail: text("recipient_email").notNull(),
  tokenHash: text("token_hash").notNull(),
  status: text("status").notNull().default("pending"),
  expiresAt: text("expires_at").notNull(),
  acceptedAt: text("accepted_at"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("nfc_transfers_token_unique").on(table.tokenHash),
  index("nfc_transfers_unit_idx").on(table.unitId, table.status, table.createdAt),
]);

export const nfcAuditLogs = sqliteTable("nfc_audit_logs", {
  id: text("id").primaryKey(),
  unitId: text("unit_id").references(() => nfcUnits.id, { onDelete: "set null" }),
  batchId: text("batch_id").references(() => nfcBatches.id, { onDelete: "set null" }),
  actorEmail: text("actor_email").notNull(),
  actorUserId: text("actor_user_id"),
  actorRole: text("actor_role").notNull().default("user"),
  action: text("action").notNull(),
  metadataJson: text("metadata_json").notNull().default("{}"),
  requestHash: text("request_hash").notNull().default(""),
  requestId: text("request_id").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("nfc_audit_logs_created_idx").on(table.createdAt),
  index("nfc_audit_logs_unit_idx").on(table.unitId, table.createdAt),
]);

// Event NFC is intentionally separate from TapLex customer NFC inventory.
export const eventNfcEvents = sqliteTable("event_nfc_events", {
  id: text("id").primaryKey(), eventCode: text("event_code").notNull(), eventName: text("event_name").notNull(), clientName: text("client_name").notNull(), ownerUserId: text("owner_user_id"), status: text("status").notNull().default("active"), startDate: text("start_date"), endDate: text("end_date"), defaultDestination: text("default_destination").notNull(), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => [uniqueIndex("event_nfc_events_code_unique").on(t.eventCode)]);

export const eventNfcTags = sqliteTable("event_nfc_tags", {
  membershipId: text("membership_id").references(()=>memberships.id,{onDelete:"set null"}),
  id: text("id").primaryKey(), eventId: text("event_id").notNull().references(() => eventNfcEvents.id, { onDelete: "cascade" }), eventCode: text("event_code").notNull(), tagId: text("tag_id").notNull(), tagType: text("tag_type").notNull(), status: text("status").notNull().default("active"), destinationUrl: text("destination_url"), nfcUid: text("nfc_uid"), tapCount: integer("tap_count").notNull().default(0), lastTappedAt: text("last_tapped_at"), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => [uniqueIndex("event_nfc_tags_event_tag_unique").on(t.eventCode, t.tagId), index("event_nfc_tags_lookup_idx").on(t.eventCode, t.tagId)]);

export const eventNfcTaps = sqliteTable("event_nfc_taps", {
  id: text("id").primaryKey(), eventId: text("event_id").notNull(), eventCode: text("event_code").notNull(), tagId: text("tag_id").notNull(), tagType: text("tag_type").notNull(), timestamp: text("timestamp").notNull().default(sql`CURRENT_TIMESTAMP`), destination: text("destination").notNull(), resolvedDestination: text("resolved_destination").notNull().default(""), resultStatus: text("result_status").notNull().default("resolved"), requestId: text("request_id").notNull().default(""), userAgentCategory: text("user_agent_category").notNull().default("other"), operatingSystem: text("operating_system").notNull().default("other"), browser: text("browser").notNull().default("other"), referrer: text("referrer").notNull().default(""), visitorHash: text("visitor_hash").notNull(), sessionHash: text("session_hash").notNull().default(""), ipHash: text("ip_hash").notNull().default(""), dedupeMinute: text("dedupe_minute").notNull(), primaryDedupeKey: text("primary_dedupe_key"), deduplicated: integer("deduplicated", { mode: "boolean" }).notNull().default(false),
}, (t) => [uniqueIndex("event_nfc_taps_primary_unique").on(t.primaryDedupeKey), index("event_nfc_taps_event_idx").on(t.eventCode, t.timestamp)]);

// Memberships deliberately share TapLex's resolver and event records, while keeping
// customer credentials separate from profile inventory.
export const membershipContentLinks = sqliteTable("membership_content_links", {
  id: text("id").primaryKey(), programId: text("program_id").notNull().references(() => membershipPrograms.id, { onDelete: "cascade" }),
  experienceId: text("experience_id").notNull().references(() => experiences.id, { onDelete: "cascade" }),
  tierId: text("tier_id").references(() => membershipTiers.id, { onDelete: "cascade" }),
}, t => [index("membership_content_program_idx").on(t.programId), uniqueIndex("membership_content_link_unique").on(t.programId,t.experienceId,t.tierId)]);
export const membershipSales = sqliteTable("membership_sales", {
  id:text("id").primaryKey(), programId:text("program_id").notNull().references(()=>membershipPrograms.id),
  tierId:text("tier_id").notNull().references(()=>membershipTiers.id), email:text("email").notNull(),
  memberName:text("member_name").notNull(), amountCents:integer("amount_cents").notNull(),
  status:text("status").notNull().default("pending"), sessionId:text("session_id"),
  subscriptionId:text("subscription_id"), paymentIntentId:text("payment_intent_id"),
  billingType:text("billing_type").notNull(), fulfillment:text("fulfillment").notNull(),
  expiresAt:text("expires_at"), termsAcceptedAt:text("terms_accepted_at").notNull(),
  shippingJson:text("shipping_json").notNull().default("{}"),
  createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
},t=>[uniqueIndex("membership_sales_session_unique").on(t.sessionId), index("membership_sales_program_idx").on(t.programId,t.createdAt),index("membership_sales_subscription_idx").on(t.subscriptionId)]);
export const membershipProgramTags = sqliteTable("membership_program_tags", {
  token: text("token").primaryKey(), programId: text("program_id").notNull().references(() => membershipPrograms.id, { onDelete: "cascade" }),
  label: text("label").notNull(), destination: text("destination").notNull().default("home"),
  active: integer("active", { mode: "boolean" }).notNull().default(true), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, t => [index("membership_program_tags_program_idx").on(t.programId)]);
export const setupTaps=sqliteTable("setup_taps",{
 token:text("token").primaryKey(),label:text("label").notNull(),ownerEmail:text("owner_email").notNull(),
 destination:text("destination"),experienceId:text("experience_id").references(()=>experiences.id,{onDelete:"set null"}),
 createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
},t=>[index("setup_taps_owner_idx").on(t.ownerEmail,t.createdAt)]);
export const membershipPrograms = sqliteTable("membership_programs", {
  sellerProfileId: text("seller_profile_id").references(() => profiles.id),
  automaticTax: integer("automatic_tax", {mode:"boolean"}).notNull().default(false),
  id: text("id").primaryKey(), ownerUserId: text("owner_user_id"), slug: text("slug").notNull(), name: text("name").notNull(), brandName: text("brand_name").notNull(), description: text("description").notNull().default(""), logoKey: text("logo_key"), coverKey: text("cover_key"), visibility: text("visibility").notNull().default("public"), status: text("status").notNull().default("draft"), startDate: text("start_date"), endDate: text("end_date"), renewalType: text("renewal_type").notNull().default("one_time"), terms: text("terms").notNull().default(""), contactEmail: text("contact_email").notNull().default(""), colorsJson: text("colors_json").notNull().default('{"accent":"#d6ad43","background":"#090909"}'), blocksJson: text("blocks_json").notNull().default("[]"), demoData: integer("demo_data", { mode: "boolean" }).notNull().default(false), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => [uniqueIndex("membership_programs_slug_unique").on(t.slug), index("membership_programs_owner_status_idx").on(t.ownerUserId, t.status, t.createdAt)]);

export const membershipTiers = sqliteTable("membership_tiers", { productId: text("product_id").references(() => products.id), id: text("id").primaryKey(), programId: text("program_id").notNull().references(() => membershipPrograms.id, { onDelete: "cascade" }), name: text("name").notNull(), description: text("description").notNull().default(""), priceCents: integer("price_cents").notNull().default(0), billingType: text("billing_type").notNull().default("one_time"), physicalProduct: text("physical_product").notNull().default("digital"), entriesIncluded: integer("entries_included").notNull().default(0), vipEligible: integer("vip_eligible", { mode: "boolean" }).notNull().default(false), guestPasses: integer("guest_passes").notNull().default(0), discountPercent: integer("discount_percent").notNull().default(0), perksJson: text("perks_json").notNull().default("[]"), expirationDays: integer("expiration_days"), maxMembers: integer("max_members"), status: text("status").notNull().default("available"), sortOrder: integer("sort_order").notNull().default(0), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [index("membership_tiers_program_order_idx").on(t.programId, t.status, t.sortOrder)]);

export const memberships = sqliteTable("memberships", { id: text("id").primaryKey(), programId: text("program_id").notNull().references(() => membershipPrograms.id, { onDelete: "cascade" }), tierId: text("tier_id").notNull().references(() => membershipTiers.id), memberUserId: text("member_user_id").references(() => taplexUsers.id, { onDelete: "set null" }), memberName: text("member_name").notNull(), email: text("email").notNull().default(""), phone: text("phone").notNull().default(""), status: text("status").notNull().default("pending"), startsAt: text("starts_at").notNull().default(sql`CURRENT_TIMESTAMP`), expiresAt: text("expires_at"), stripeCustomerId: text("stripe_customer_id"), stripeSubscriptionId: text("stripe_subscription_id"), emailConsent: integer("email_consent", { mode: "boolean" }).notNull().default(false), smsConsent: integer("sms_consent", { mode: "boolean" }).notNull().default(false), termsAcceptedAt: text("terms_accepted_at"), notes: text("notes").notNull().default(""), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [index("memberships_program_status_idx").on(t.programId, t.status, t.expiresAt), index("memberships_email_idx").on(t.email)]);

export const membershipTags = sqliteTable("membership_tags", { id: text("id").primaryKey(), membershipId: text("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }), tagId: text("tag_id").notNull(), serialNumber: text("serial_number"), formFactor: text("form_factor").notNull().default("band"), status: text("status").notNull().default("prepared"), currentDestination: text("current_destination").notNull().default("membership_home"), lastTappedAt: text("last_tapped_at"), assignedAt: text("assigned_at"), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`), updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [uniqueIndex("membership_tags_tag_unique").on(t.tagId), uniqueIndex("membership_tags_serial_unique").on(t.serialNumber), index("membership_tags_membership_idx").on(t.membershipId, t.status)]);

export const membershipEventAccess = sqliteTable("membership_event_access", { id: text("id").primaryKey(), eventId: text("event_id").notNull().references(() => eventNfcEvents.id, { onDelete: "cascade" }), programId: text("program_id").notNull().references(() => membershipPrograms.id, { onDelete: "cascade" }), tierId: text("tier_id").references(() => membershipTiers.id, { onDelete: "cascade" }), entryType: text("entry_type").notNull().default("general"), maxEntries: integer("max_entries").notNull().default(1), reentryAllowed: integer("reentry_allowed", { mode: "boolean" }).notNull().default(false), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [uniqueIndex("membership_event_access_unique").on(t.eventId, t.programId, t.tierId), index("membership_event_access_event_idx").on(t.eventId, t.programId)]);

export const membershipCheckins = sqliteTable("membership_checkins", { id: text("id").primaryKey(), membershipId: text("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }), eventId: text("event_id").notNull().references(() => eventNfcEvents.id, { onDelete: "cascade" }), tagId: text("tag_id").notNull(), result: text("result").notNull(), reason: text("reason").notNull().default(""), entryType: text("entry_type").notNull().default("general"), staffEmail: text("staff_email"), deviceId: text("device_id"), checkedInAt: text("checked_in_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [index("membership_checkins_event_member_idx").on(t.eventId, t.membershipId, t.checkedInAt), index("membership_checkins_event_result_idx").on(t.eventId, t.result, t.checkedInAt)]);

export const membershipDestinationSchedules = sqliteTable("membership_destination_schedules", { id: text("id").primaryKey(), tagId: text("tag_id").notNull().references(() => membershipTags.id, { onDelete: "cascade" }), destinationType: text("destination_type").notNull(), destination: text("destination").notNull(), startAt: text("start_at").notNull(), endAt: text("end_at"), priority: integer("priority").notNull().default(0), enabled: integer("enabled", { mode: "boolean" }).notNull().default(true), createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`) }, (t) => [index("membership_destination_schedules_tag_time_idx").on(t.tagId, t.enabled, t.startAt, t.endAt)]);

export const experienceConnections = sqliteTable("experience_connections", {
 id:text("id").primaryKey(), experienceId:text("experience_id").notNull().references(()=>experiences.id,{onDelete:"cascade"}),
 eventId:text("event_id").references(()=>eventNfcEvents.id,{onDelete:"cascade"}),
 programId:text("program_id").references(()=>membershipPrograms.id,{onDelete:"cascade"}),
 productId:text("product_id").references(()=>products.id,{onDelete:"cascade"}),
 assetId:text("asset_id").references(()=>bookableAssets.id,{onDelete:"cascade"}),
 profileId:text("profile_id").references(()=>profiles.id,{onDelete:"cascade"}),
 linkedExperienceId:text("linked_experience_id").references(()=>experiences.id,{onDelete:"cascade"}),
 tagId:text("tag_id").references(()=>eventNfcTags.id,{onDelete:"cascade"}),
 unitId:text("unit_id").references(()=>nfcUnits.id,{onDelete:"cascade"}),
 createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
},t=>[index("experience_connections_experience_idx").on(t.experienceId)]);
export const membershipProductLinks = sqliteTable("membership_product_links", {
 id:text("id").primaryKey(), programId:text("program_id").notNull().references(()=>membershipPrograms.id,{onDelete:"cascade"}),
 tierId:text("tier_id").references(()=>membershipTiers.id,{onDelete:"cascade"}), productId:text("product_id").notNull().references(()=>products.id,{onDelete:"cascade"}),
},t=>[index("membership_products_program_idx").on(t.programId)]);

export const nfcSecurityProfiles = sqliteTable("nfc_security_profiles", {
 id:text("id").primaryKey(), name:text("name").notNull(), sdmFormat:text("sdm_format").notNull().default("ENCRYPTED_PICC_EMPTY_MAC"),
 createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`)
});
export const nfcAuthEvents = sqliteTable("nfc_auth_events", {
 id:text("id").primaryKey(), unitId:text("unit_id").references(()=>nfcUnits.id,{onDelete:"set null"}),
 authResult:text("auth_result").notNull(), freshnessResult:text("freshness_result").notNull(),
 counter:integer("counter"), keyVersion:integer("key_version"), destinationId:text("destination_id").references(()=>nfcDestinations.id,{onDelete:"set null"}),
 requestId:text("request_id").notNull(), purpose:text("purpose").notNull().default("tap"),
 createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`)
},t=>[index("nfc_auth_events_unit_idx").on(t.unitId,t.createdAt), uniqueIndex("nfc_auth_fresh_counter_unique").on(t.unitId,t.counter).where(sql`auth_result='VERIFIED' AND freshness_result='FRESH' AND purpose='tap'`)]);
export const nfcProvisioningJobs=sqliteTable("nfc_provisioning_jobs",{
 id:text("id").primaryKey(),unitId:text("unit_id").notNull().references(()=>nfcUnits.id,{onDelete:"restrict"}),
 status:text("status").notNull().default("QUEUED"),actorEmail:text("actor_email").notNull(),keyReference:text("key_reference").notNull(),keyVersion:integer("key_version").notNull(),
 tokenHash:text("token_hash").notNull(),expiresAt:text("expires_at").notNull(),expectedUidHash:text("expected_uid_hash"),
 failureCode:text("failure_code"),createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),completedAt:text("completed_at")
});
export const nfcSecurityAlerts=sqliteTable("nfc_security_alerts",{
 id:text("id").primaryKey(),unitId:text("unit_id").references(()=>nfcUnits.id,{onDelete:"set null"}),eventId:text("event_id").references(()=>nfcAuthEvents.id,{onDelete:"set null"}),
 kind:text("kind").notNull(),createdAt:text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),resolvedAt:text("resolved_at")
});

export const experienceContacts = sqliteTable("experience_contacts", {
  id: text("id").primaryKey(),
  experienceId: text("experience_id").notNull().references(() => experiences.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  message: text("message").notNull().default(""),
  responsesJson: text("responses_json").notNull().default("{}"),
  notificationEmail: text("notification_email").notNull().default(""),
  notificationStatus: text("notification_status").notNull().default("off"),
  notificationSentAt: text("notification_sent_at"),
  consentText: text("consent_text").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, t => [index("experience_contacts_experience_idx").on(t.experienceId, t.createdAt)]);
