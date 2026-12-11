CREATE TABLE `event_nfc_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event_code` text NOT NULL,
	`event_name` text NOT NULL,
	`client_name` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`start_date` text,
	`end_date` text,
	`default_destination` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_nfc_events_code_unique` ON `event_nfc_events` (`event_code`);--> statement-breakpoint
CREATE TABLE `event_nfc_tags` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`event_code` text NOT NULL,
	`tag_id` text NOT NULL,
	`tag_type` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`destination_url` text,
	`nfc_uid` text,
	`tap_count` integer DEFAULT 0 NOT NULL,
	`last_tapped_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `event_nfc_events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_nfc_tags_event_tag_unique` ON `event_nfc_tags` (`event_code`,`tag_id`);--> statement-breakpoint
CREATE INDEX `event_nfc_tags_lookup_idx` ON `event_nfc_tags` (`event_code`,`tag_id`);--> statement-breakpoint
CREATE TABLE `event_nfc_taps` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`event_code` text NOT NULL,
	`tag_id` text NOT NULL,
	`tag_type` text NOT NULL,
	`timestamp` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`destination` text NOT NULL,
	`user_agent_category` text DEFAULT 'other' NOT NULL,
	`referrer` text DEFAULT '' NOT NULL,
	`visitor_hash` text NOT NULL,
	`dedupe_minute` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_nfc_taps_dedupe_unique` ON `event_nfc_taps` (`event_code`,`tag_id`,`visitor_hash`,`dedupe_minute`);--> statement-breakpoint
CREATE INDEX `event_nfc_taps_event_idx` ON `event_nfc_taps` (`event_code`,`timestamp`);