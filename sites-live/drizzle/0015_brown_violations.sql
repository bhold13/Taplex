CREATE TABLE `membership_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`membership_id` text NOT NULL,
	`event_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`result` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`entry_type` text DEFAULT 'general' NOT NULL,
	`staff_email` text,
	`device_id` text,
	`checked_in_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event_nfc_events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_checkins_event_member_idx` ON `membership_checkins` (`event_id`,`membership_id`,`checked_in_at`);--> statement-breakpoint
CREATE INDEX `membership_checkins_event_result_idx` ON `membership_checkins` (`event_id`,`result`,`checked_in_at`);--> statement-breakpoint
CREATE TABLE `membership_destination_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`tag_id` text NOT NULL,
	`destination_type` text NOT NULL,
	`destination` text NOT NULL,
	`start_at` text NOT NULL,
	`end_at` text,
	`priority` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`tag_id`) REFERENCES `membership_tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_destination_schedules_tag_time_idx` ON `membership_destination_schedules` (`tag_id`,`enabled`,`start_at`,`end_at`);--> statement-breakpoint
CREATE TABLE `membership_event_access` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`program_id` text NOT NULL,
	`tier_id` text,
	`entry_type` text DEFAULT 'general' NOT NULL,
	`max_entries` integer DEFAULT 1 NOT NULL,
	`reentry_allowed` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `event_nfc_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tier_id`) REFERENCES `membership_tiers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_event_access_unique` ON `membership_event_access` (`event_id`,`program_id`,`tier_id`);--> statement-breakpoint
CREATE INDEX `membership_event_access_event_idx` ON `membership_event_access` (`event_id`,`program_id`);--> statement-breakpoint
CREATE TABLE `membership_programs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`brand_name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`logo_key` text,
	`cover_key` text,
	`visibility` text DEFAULT 'public' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`start_date` text,
	`end_date` text,
	`renewal_type` text DEFAULT 'one_time' NOT NULL,
	`terms` text DEFAULT '' NOT NULL,
	`contact_email` text DEFAULT '' NOT NULL,
	`colors_json` text DEFAULT '{"accent":"#d6ad43","background":"#090909"}' NOT NULL,
	`blocks_json` text DEFAULT '[]' NOT NULL,
	`demo_data` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_programs_slug_unique` ON `membership_programs` (`slug`);--> statement-breakpoint
CREATE INDEX `membership_programs_owner_status_idx` ON `membership_programs` (`owner_user_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `membership_tags` (
	`id` text PRIMARY KEY NOT NULL,
	`membership_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`serial_number` text,
	`form_factor` text DEFAULT 'band' NOT NULL,
	`status` text DEFAULT 'prepared' NOT NULL,
	`current_destination` text DEFAULT 'membership_home' NOT NULL,
	`last_tapped_at` text,
	`assigned_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_tags_tag_unique` ON `membership_tags` (`tag_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_tags_serial_unique` ON `membership_tags` (`serial_number`);--> statement-breakpoint
CREATE INDEX `membership_tags_membership_idx` ON `membership_tags` (`membership_id`,`status`);--> statement-breakpoint
CREATE TABLE `membership_tiers` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`price_cents` integer DEFAULT 0 NOT NULL,
	`billing_type` text DEFAULT 'one_time' NOT NULL,
	`physical_product` text DEFAULT 'digital' NOT NULL,
	`entries_included` integer DEFAULT 0 NOT NULL,
	`vip_eligible` integer DEFAULT false NOT NULL,
	`guest_passes` integer DEFAULT 0 NOT NULL,
	`discount_percent` integer DEFAULT 0 NOT NULL,
	`perks_json` text DEFAULT '[]' NOT NULL,
	`expiration_days` integer,
	`max_members` integer,
	`status` text DEFAULT 'available' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_tiers_program_order_idx` ON `membership_tiers` (`program_id`,`status`,`sort_order`);--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`tier_id` text NOT NULL,
	`member_user_id` text,
	`member_name` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`starts_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`expires_at` text,
	`stripe_customer_id` text,
	`stripe_subscription_id` text,
	`email_consent` integer DEFAULT false NOT NULL,
	`sms_consent` integer DEFAULT false NOT NULL,
	`terms_accepted_at` text,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tier_id`) REFERENCES `membership_tiers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `memberships_program_status_idx` ON `memberships` (`program_id`,`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `memberships_email_idx` ON `memberships` (`email`);