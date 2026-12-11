CREATE TABLE `nfc_auth_events` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text,
	`auth_result` text NOT NULL,
	`freshness_result` text NOT NULL,
	`counter` integer,
	`key_version` integer,
	`destination_id` text,
	`request_id` text NOT NULL,
	`purpose` text DEFAULT 'tap' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`destination_id`) REFERENCES `nfc_destinations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `nfc_auth_events_unit_idx` ON `nfc_auth_events` (`unit_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `nfc_auth_fresh_counter_unique` ON `nfc_auth_events` (`unit_id`,`counter`) WHERE auth_result='VERIFIED' AND freshness_result='FRESH' AND purpose='tap';--> statement-breakpoint
CREATE TABLE `nfc_provisioning_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`status` text DEFAULT 'QUEUED' NOT NULL,
	`actor_email` text NOT NULL,
	`key_reference` text NOT NULL,
	`key_version` integer NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`expected_uid_hash` text,
	`failure_code` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE TABLE `nfc_security_alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text,
	`event_id` text,
	`kind` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`event_id`) REFERENCES `nfc_auth_events`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `nfc_security_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sdm_format` text DEFAULT 'ENCRYPTED_PICC_EMPTY_MAC' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `batch_purpose` text DEFAULT 'profile' NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_batches` ADD `security_mode` text DEFAULT 'STANDARD' NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `security_mode` text DEFAULT 'STANDARD' NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `security_status` text DEFAULT 'NOT_CONFIGURED' NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `security_profile_id` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `security_key_version` integer;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `security_key_reference` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `chip_uid_encrypted` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `chip_uid_hash` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `last_verified_counter` integer;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `last_verified_at` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `last_auth_event_id` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `provisioned_at` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `revoked_at` text;