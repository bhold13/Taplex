ALTER TABLE `profiles` ADD `stripe_connected_account_id` text;--> statement-breakpoint
ALTER TABLE `profiles` ADD `stripe_payouts_status` text DEFAULT 'not_connected' NOT NULL;