CREATE TABLE IF NOT EXISTS `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`connected_profile_id` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`met_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `taplex_users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connected_profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `connections_owner_profile_unique` ON `connections` (`owner_user_id`,`connected_profile_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `connections_owner_met_idx` ON `connections` (`owner_user_id`,`met_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `profile_gallery_items` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`image_key` text NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`alt_text` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `profile_gallery_profile_order_idx` ON `profile_gallery_items` (`profile_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `store_events` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`product_id` text,
	`event_type` text NOT NULL,
	`revenue_cents` integer DEFAULT 0 NOT NULL,
	`referrer_host` text DEFAULT '' NOT NULL,
	`device_class` text DEFAULT 'other' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `store_events_profile_idx` ON `store_events` (`profile_id`,`event_type`,`created_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `store_events_product_idx` ON `store_events` (`product_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `products` ADD `profile_id` text;--> statement-breakpoint
ALTER TABLE `products` ADD `category` text DEFAULT 'TapLex Gear' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `archived` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `product_type` text DEFAULT 'physical' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `variants_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `requires_shipping` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `taxable` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `nfc_reserve_required` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `sort_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `products_profile_store_idx` ON `products` (`profile_id`,`active`,`archived`,`sort_order`);
