ALTER TABLE `experience_contacts` ADD `notification_email` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `experience_contacts` ADD `notification_status` text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `experience_contacts` ADD `notification_sent_at` text;