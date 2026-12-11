CREATE TABLE `experiences` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`subtitle` text DEFAULT '' NOT NULL,
	`experience_type` text DEFAULT 'general' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`hero_image` text,
	`logo` text,
	`description` text DEFAULT '' NOT NULL,
	`theme` text DEFAULT 'obsidian' NOT NULL,
	`content_json` text DEFAULT '{}' NOT NULL,
	`start_date` text,
	`end_date` text,
	`timezone` text DEFAULT 'America/Los_Angeles' NOT NULL,
	`published_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `experiences_slug_unique` ON `experiences` (`slug`);--> statement-breakpoint
CREATE INDEX `experiences_owner_status_idx` ON `experiences` (`owner_user_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `nfc_schedule_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`unit_id` text NOT NULL,
	`name` text NOT NULL,
	`start_at` text NOT NULL,
	`end_at` text NOT NULL,
	`timezone` text DEFAULT 'America/Los_Angeles' NOT NULL,
	`destination_type` text NOT NULL,
	`destination_url` text,
	`destination_experience_id` text,
	`repeat_type` text DEFAULT 'one_time' NOT NULL,
	`priority` integer DEFAULT 60 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination_experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `nfc_schedule_rules_unit_time_idx` ON `nfc_schedule_rules` (`unit_id`,`enabled`,`start_at`,`end_at`);