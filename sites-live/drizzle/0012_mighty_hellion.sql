CREATE TABLE `profile_contact_consent_events` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`channel` text NOT NULL,
	`action` text NOT NULL,
	`language_version` text NOT NULL,
	`source` text DEFAULT 'unknown' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `profile_contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_contact_consent_events_contact_idx` ON `profile_contact_consent_events` (`contact_id`,`channel`,`created_at`);--> statement-breakpoint
CREATE TABLE `profile_contact_events` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`event_type` text NOT NULL,
	`source` text DEFAULT 'unknown' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_contact_events_profile_idx` ON `profile_contact_events` (`profile_id`,`event_type`,`created_at`);--> statement-breakpoint
CREATE TABLE `profile_contact_interactions` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`source` text DEFAULT 'unknown' NOT NULL,
	`how_we_met` text DEFAULT '' NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`email_consent_observed` integer DEFAULT false NOT NULL,
	`sms_consent_observed` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `profile_contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_contact_interactions_contact_idx` ON `profile_contact_interactions` (`contact_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `profile_contact_settings` (
	`profile_id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`title` text DEFAULT 'Join My Phone/Email List' NOT NULL,
	`description` text DEFAULT 'Share your contact details so we can stay connected.' NOT NULL,
	`show_last_name` integer DEFAULT true NOT NULL,
	`show_how_we_met` integer DEFAULT true NOT NULL,
	`show_message` integer DEFAULT true NOT NULL,
	`show_email_consent` integer DEFAULT true NOT NULL,
	`show_sms_consent` integer DEFAULT true NOT NULL,
	`digest_frequency` text DEFAULT 'off' NOT NULL,
	`last_digest_at` text,
	`consent_language_version` text DEFAULT '2026-08-28-v1' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_contact_settings_owner_idx` ON `profile_contact_settings` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `profile_contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`first_name` text NOT NULL,
	`last_name` text DEFAULT '' NOT NULL,
	`normalized_email` text DEFAULT '' NOT NULL,
	`normalized_phone` text DEFAULT '' NOT NULL,
	`how_we_met` text DEFAULT '' NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`owner_notes` text DEFAULT '' NOT NULL,
	`email_consent` integer DEFAULT false NOT NULL,
	`email_consent_timestamp` text,
	`sms_consent` integer DEFAULT false NOT NULL,
	`sms_consent_timestamp` text,
	`email_unsubscribed_at` text,
	`sms_unsubscribed_at` text,
	`consent_language_version` text NOT NULL,
	`source` text DEFAULT 'unknown' NOT NULL,
	`latest_interaction_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_contacts_profile_created_idx` ON `profile_contacts` (`profile_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `profile_contacts_owner_created_idx` ON `profile_contacts` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `profile_contacts_profile_email_unique` ON `profile_contacts` (`profile_id`,`normalized_email`) WHERE "profile_contacts"."normalized_email" <> '';--> statement-breakpoint
CREATE UNIQUE INDEX `profile_contacts_profile_phone_unique` ON `profile_contacts` (`profile_id`,`normalized_phone`) WHERE "profile_contacts"."normalized_phone" <> '';