CREATE TABLE `experience_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`experience_id` text NOT NULL,
	`event_id` text,
	`program_id` text,
	`product_id` text,
	`asset_id` text,
	`profile_id` text,
	`linked_experience_id` text,
	`tag_id` text,
	`unit_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `event_nfc_events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `bookable_assets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`linked_experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `event_nfc_tags`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`unit_id`) REFERENCES `nfc_units`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `experience_connections_experience_idx` ON `experience_connections` (`experience_id`);--> statement-breakpoint
CREATE TABLE `membership_content_links` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`experience_id` text NOT NULL,
	`tier_id` text,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tier_id`) REFERENCES `membership_tiers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_content_program_idx` ON `membership_content_links` (`program_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_content_link_unique` ON `membership_content_links` (`program_id`,`experience_id`,`tier_id`);--> statement-breakpoint
CREATE TABLE `membership_product_links` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`tier_id` text,
	`product_id` text NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tier_id`) REFERENCES `membership_tiers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_products_program_idx` ON `membership_product_links` (`program_id`);--> statement-breakpoint
CREATE TABLE `membership_program_tags` (
	`token` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`label` text NOT NULL,
	`destination` text DEFAULT 'home' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `membership_program_tags_program_idx` ON `membership_program_tags` (`program_id`);--> statement-breakpoint
CREATE TABLE `membership_sales` (
	`id` text PRIMARY KEY NOT NULL,
	`program_id` text NOT NULL,
	`tier_id` text NOT NULL,
	`email` text NOT NULL,
	`member_name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`session_id` text,
	`subscription_id` text,
	`payment_intent_id` text,
	`billing_type` text NOT NULL,
	`fulfillment` text NOT NULL,
	`expires_at` text,
	`terms_accepted_at` text NOT NULL,
	`shipping_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `membership_programs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tier_id`) REFERENCES `membership_tiers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_sales_session_unique` ON `membership_sales` (`session_id`);--> statement-breakpoint
CREATE INDEX `membership_sales_program_idx` ON `membership_sales` (`program_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `membership_sales_subscription_idx` ON `membership_sales` (`subscription_id`);--> statement-breakpoint
CREATE TABLE `setup_taps` (
	`token` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`owner_email` text NOT NULL,
	`destination` text,
	`experience_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`experience_id`) REFERENCES `experiences`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `setup_taps_owner_idx` ON `setup_taps` (`owner_email`,`created_at`);--> statement-breakpoint
ALTER TABLE `experiences` ADD `visibility` text DEFAULT 'public' NOT NULL;--> statement-breakpoint
ALTER TABLE `membership_programs` ADD `seller_profile_id` text REFERENCES profiles(id);--> statement-breakpoint
ALTER TABLE `membership_programs` ADD `automatic_tax` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `membership_tiers` ADD `product_id` text REFERENCES products(id);--> statement-breakpoint
ALTER TABLE `products` ADD `store_scope` text DEFAULT 'unassigned' NOT NULL;