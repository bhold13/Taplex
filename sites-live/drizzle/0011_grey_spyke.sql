-- TapLex NFC production hardening.
-- Existing resolver identities and customer records are preserved in place.

CREATE TABLE IF NOT EXISTS `nfc_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_number` text NOT NULL,
	`product_type` text NOT NULL,
	`color` text DEFAULT '' NOT NULL,
	`sku` text NOT NULL,
	`quantity` integer NOT NULL,
	`created_by_email` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_batches_number_unique` ON `nfc_batches` (`batch_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_batches_created_idx` ON `nfc_batches` (`created_at`);
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `supplier` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `purchase_date` text;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `chip_type` text DEFAULT 'NTAG213' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `form_factor` text DEFAULT 'tag' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `notes` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `status` text DEFAULT 'active' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `updated_at` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `nfc_batches` SET `updated_at`=`created_at` WHERE `updated_at`='';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_batches_status_idx` ON `nfc_batches` (`status`,`updated_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_units` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`serial_number` text NOT NULL,
	`slug_hash` text NOT NULL,
	`status` text DEFAULT 'inventory' NOT NULL,
	`status_before_freeze` text,
	`owner_user_id` text,
	`profile_id` text,
	`order_id` text,
	`purchaser_email` text,
	`replacement_for_id` text,
	`replaced_by_id` text,
	`claimed_at` text,
	`activated_at` text,
	`last_tapped_at` text,
	`tap_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `nfc_batches`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_units_serial_unique` ON `nfc_units` (`serial_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_units_slug_hash_unique` ON `nfc_units` (`slug_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_units_status_idx` ON `nfc_units` (`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_units_batch_idx` ON `nfc_units` (`batch_id`,`serial_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_units_owner_idx` ON `nfc_units` (`owner_user_id`,`status`);
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `resolver_token` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `claim_token_hash` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `claim_token_used_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `claim_token_expires_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `nfc_uid` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `sku` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `chip_type` text DEFAULT 'NTAG213' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `product_type` text DEFAULT 'NFC Tag' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `form_factor` text DEFAULT 'tag' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `color` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `experience_type` text DEFAULT 'taplex_profile' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `destination_id` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `programming_status` text DEFAULT 'unprogrammed' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `writable_status` text DEFAULT 'writable' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `programmed_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `verified_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `installed_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `locked_at` text;
--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `metadata_json` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
UPDATE `nfc_units`
SET `sku` = COALESCE((SELECT `sku` FROM `nfc_batches` WHERE `nfc_batches`.`id`=`nfc_units`.`batch_id`),''),
    `chip_type` = COALESCE((SELECT `chip_type` FROM `nfc_batches` WHERE `nfc_batches`.`id`=`nfc_units`.`batch_id`),'NTAG213'),
    `product_type` = COALESCE((SELECT `product_type` FROM `nfc_batches` WHERE `nfc_batches`.`id`=`nfc_units`.`batch_id`),'NFC Tag'),
    `form_factor` = COALESCE((SELECT `form_factor` FROM `nfc_batches` WHERE `nfc_batches`.`id`=`nfc_units`.`batch_id`),'tag'),
    `color` = COALESCE((SELECT `color` FROM `nfc_batches` WHERE `nfc_batches`.`id`=`nfc_units`.`batch_id`),'');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_units_resolver_token_unique` ON `nfc_units` (`resolver_token`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_units_claim_token_hash_unique` ON `nfc_units` (`claim_token_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_units_destination_idx` ON `nfc_units` (`destination_id`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_units_uid_idx` ON `nfc_units` (`nfc_uid`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_destinations` (
	`id` text PRIMARY KEY NOT NULL,
	`public_token` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`experience_type` text NOT NULL,
	`internal_path` text,
	`external_url` text,
	`active` integer DEFAULT true NOT NULL,
	`configuration_json` text DEFAULT '{}' NOT NULL,
	`campaign_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_destinations_public_token_unique` ON `nfc_destinations` (`public_token`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_destinations_owner_idx` ON `nfc_destinations` (`owner_user_id`,`active`,`updated_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_music_experiences` (
	`destination_id` text PRIMARY KEY NOT NULL,
	`artist_name` text NOT NULL,
	`song_title` text NOT NULL,
	`cover_artwork_url` text,
	`audio_url` text NOT NULL,
	`spotify_url` text,
	`apple_music_url` text,
	`youtube_url` text,
	`soundcloud_url` text,
	`download_url` text,
	`download_allowed` integer DEFAULT false NOT NULL,
	`fan_capture_mode` text DEFAULT 'email' NOT NULL,
	`tip_url` text,
	`merchandise_url` text,
	`booking_url` text,
	`release_status` text DEFAULT 'published' NOT NULL,
	`scheduled_release_at` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`destination_id`) REFERENCES `nfc_destinations`(`id`) ON UPDATE no action ON DELETE cascade
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_tap_events` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`event_minute` text NOT NULL,
	`visitor_hash` text NOT NULL,
	`referrer_host` text DEFAULT '' NOT NULL,
	`device_class` text DEFAULT 'other' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_tap_events_dedupe_unique` ON `nfc_tap_events` (`unit_id`,`event_minute`,`visitor_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_tap_events_unit_idx` ON `nfc_tap_events` (`unit_id`,`created_at`);
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `destination_id` text;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `event_id` text;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `primary_dedupe_key` text;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `session_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `ip_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `request_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `result_status` text DEFAULT 'resolved' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `operating_system` text DEFAULT 'other' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `browser` text DEFAULT 'other' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `resolved_destination` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_tap_events` ADD `deduplicated` integer DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE `nfc_tap_events` SET `primary_dedupe_key`='legacy:' || `id` WHERE `primary_dedupe_key` IS NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS `nfc_tap_events_dedupe_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_tap_events_primary_unique` ON `nfc_tap_events` (`primary_dedupe_key`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_tap_events_destination_idx` ON `nfc_tap_events` (`destination_id`,`created_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_conversion_events` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`destination_id` text,
	`owner_user_id` text,
	`campaign_id` text,
	`event_id` text,
	`event_type` text NOT NULL,
	`request_id` text NOT NULL,
	`visitor_hash` text DEFAULT '' NOT NULL,
	`session_hash` text DEFAULT '' NOT NULL,
	`result_status` text DEFAULT 'recorded' NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_conversion_events_unit_idx` ON `nfc_conversion_events` (`unit_id`,`event_type`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_conversion_events_destination_idx` ON `nfc_conversion_events` (`destination_id`,`event_type`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_conversion_events_owner_idx` ON `nfc_conversion_events` (`owner_user_id`,`created_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_leads` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`destination_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`channel` text NOT NULL,
	`contact_value` text NOT NULL,
	`contact_hash` text NOT NULL,
	`consent_text` text NOT NULL,
	`consented_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination_id`) REFERENCES `nfc_destinations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_leads_destination_contact_unique` ON `nfc_leads` (`destination_id`,`channel`,`contact_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_leads_owner_idx` ON `nfc_leads` (`owner_user_id`,`created_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`initiated_by_email` text NOT NULL,
	`recipient_email` text NOT NULL,
	`token_hash` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` text NOT NULL,
	`accepted_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `nfc_transfers_token_unique` ON `nfc_transfers` (`token_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_transfers_unit_idx` ON `nfc_transfers` (`unit_id`,`status`,`created_at`);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `nfc_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text,
	`batch_id` text,
	`actor_email` text NOT NULL,
	`action` text NOT NULL,
	`metadata_json` text DEFAULT '{}' NOT NULL,
	`request_hash` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`batch_id`) REFERENCES `nfc_batches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_audit_logs_created_idx` ON `nfc_audit_logs` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `nfc_audit_logs_unit_idx` ON `nfc_audit_logs` (`unit_id`,`created_at`);
--> statement-breakpoint
ALTER TABLE `nfc_audit_logs` ADD `actor_user_id` text;
--> statement-breakpoint
ALTER TABLE `nfc_audit_logs` ADD `actor_role` text DEFAULT 'user' NOT NULL;
--> statement-breakpoint
ALTER TABLE `nfc_audit_logs` ADD `request_id` text DEFAULT '' NOT NULL;

--> statement-breakpoint
ALTER TABLE `event_nfc_events` ADD `owner_user_id` text;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `resolved_destination` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `result_status` text DEFAULT 'resolved' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `request_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `operating_system` text DEFAULT 'other' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `browser` text DEFAULT 'other' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `session_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `ip_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `primary_dedupe_key` text;
--> statement-breakpoint
ALTER TABLE `event_nfc_taps` ADD `deduplicated` integer DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE `event_nfc_taps` SET `primary_dedupe_key`='legacy:' || `id` WHERE `primary_dedupe_key` IS NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS `event_nfc_taps_dedupe_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `event_nfc_taps_primary_unique` ON `event_nfc_taps` (`primary_dedupe_key`);
