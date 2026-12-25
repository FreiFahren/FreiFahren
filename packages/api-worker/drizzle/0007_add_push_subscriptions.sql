CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`language` text NOT NULL,
	`last_seen_at` integer NOT NULL,
	`app_open` integer NOT NULL,
	`state_at` integer NOT NULL,
	`last_push_at` integer,
	`pushes_this_session` integer DEFAULT 0 NOT NULL,
	`covered_until` integer
);
--> statement-breakpoint
CREATE INDEX `push_subscriptions_last_seen_at_idx` ON `push_subscriptions` (`last_seen_at`);