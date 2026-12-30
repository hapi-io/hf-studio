CREATE TABLE `password_recovery_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`requested_email` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`token_hash` text,
	`token_expires_at` integer,
	`token_generated_by_user_id` text,
	`token_generated_at` integer,
	`used_at` integer,
	`invalidated_at` integer,
	`invalidation_reason` text,
	`submitted_ip` text,
	`submitted_user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`token_generated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `password_recovery_requests_user_id_idx` ON `password_recovery_requests` (`user_id`);--> statement-breakpoint
CREATE INDEX `password_recovery_requests_status_created_idx` ON `password_recovery_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `password_recovery_requests_token_hash_unique` ON `password_recovery_requests` (`token_hash`);--> statement-breakpoint
CREATE INDEX `password_recovery_requests_created_at_idx` ON `password_recovery_requests` (`created_at`);