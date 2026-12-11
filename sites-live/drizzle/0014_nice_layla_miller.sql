CREATE TABLE `asset_availability_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`asset_id` text NOT NULL,
	`day_of_week` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `bookable_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `asset_availability_asset_day_idx` ON `asset_availability_rules` (`asset_id`,`day_of_week`,`enabled`);--> statement-breakpoint
CREATE TABLE `asset_booking_slots` (
	`asset_id` text NOT NULL,
	`slot_start` text NOT NULL,
	`booking_id` text NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `bookable_assets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `asset_bookings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_booking_slots_unique` ON `asset_booking_slots` (`asset_id`,`slot_start`);--> statement-breakpoint
CREATE INDEX `asset_booking_slots_booking_idx` ON `asset_booking_slots` (`booking_id`);--> statement-breakpoint
CREATE TABLE `asset_bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`asset_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`customer_email` text DEFAULT '' NOT NULL,
	`customer_phone` text DEFAULT '' NOT NULL,
	`start_at` text NOT NULL,
	`end_at` text NOT NULL,
	`duration_minutes` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'usd' NOT NULL,
	`status` text DEFAULT 'held' NOT NULL,
	`hold_expires_at` text,
	`stripe_checkout_session_id` text,
	`reservation_number` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `bookable_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_bookings_reservation_unique` ON `asset_bookings` (`reservation_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `asset_bookings_stripe_session_unique` ON `asset_bookings` (`stripe_checkout_session_id`);--> statement-breakpoint
CREATE INDEX `asset_bookings_asset_time_idx` ON `asset_bookings` (`asset_id`,`start_at`,`end_at`,`status`);--> statement-breakpoint
CREATE TABLE `bookable_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`experience_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`asset_type` text DEFAULT 'equipment' NOT NULL,
	`brand` text DEFAULT '' NOT NULL,
	`model` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`photo_url` text,
	`capabilities` text DEFAULT '' NOT NULL,
	`hourly_rate_cents` integer NOT NULL,
	`minimum_minutes` integer DEFAULT 60 NOT NULL,
	`maximum_minutes` integer DEFAULT 480 NOT NULL,
	`booking_increment_minutes` integer DEFAULT 30 NOT NULL,
	`timezone` text DEFAULT 'America/Los_Angeles' NOT NULL,
	`rules` text DEFAULT '' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookable_assets_slug_unique` ON `bookable_assets` (`slug`);--> statement-breakpoint
CREATE INDEX `bookable_assets_owner_idx` ON `bookable_assets` (`owner_user_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `stripe_webhook_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`processed_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
