ALTER TABLE `nfc_units` ADD `secure_public_id` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_uid_hex` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_key_state` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_sdm_mode` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_destination_kind` text;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_verified_tap_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_replay_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `nfc_units` ADD `secure_invalid_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `nfc_units_secure_public_id_unique` ON `nfc_units` (`secure_public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `nfc_units_secure_uid_unique` ON `nfc_units` (`secure_uid_hex`);