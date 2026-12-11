CREATE TABLE `booking_email_notifications` (
	`booking_id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`booking_id`) REFERENCES `profile_bookings`(`id`) ON UPDATE no action ON DELETE cascade
);
