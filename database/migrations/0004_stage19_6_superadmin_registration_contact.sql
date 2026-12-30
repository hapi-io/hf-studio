CREATE TABLE `contact_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`sender_name` text NOT NULL,
	`sender_email` text NOT NULL,
	`subject` text NOT NULL,
	`message` text NOT NULL,
	`status` text DEFAULT 'unread' NOT NULL,
	`read_by_user_id` text,
	`read_at` integer,
	`submitted_ip` text,
	`submitted_user_agent` text,
	`content_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`read_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `contact_messages_status_created_idx` ON `contact_messages` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `contact_messages_created_at_idx` ON `contact_messages` (`created_at`);--> statement-breakpoint
CREATE INDEX `contact_messages_content_hash_created_idx` ON `contact_messages` (`content_hash`,`created_at`);--> statement-breakpoint
CREATE TABLE `registration_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`email` text NOT NULL,
	`display_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`reviewed_by_user_id` text,
	`reviewed_at` integer,
	`review_note` text,
	`approved_user_id` text,
	`submitted_ip` text,
	`submitted_user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`reviewed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `registration_requests_pending_username_unique` ON `registration_requests` (`username`) WHERE "registration_requests"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX `registration_requests_pending_email_unique` ON `registration_requests` (`email`) WHERE "registration_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `registration_requests_status_created_idx` ON `registration_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `registration_requests_created_at_idx` ON `registration_requests` (`created_at`);