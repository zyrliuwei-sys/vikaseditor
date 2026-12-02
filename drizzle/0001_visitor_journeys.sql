CREATE TABLE `analytics_visit_event` (
	`id` text PRIMARY KEY NOT NULL,
	`visitor_id` text NOT NULL,
	`kind` text NOT NULL,
	`detail` text,
	`reference` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`visitor_id`) REFERENCES `analytics_visitor`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_analytics_visit_event_visitor_time` ON `analytics_visit_event` (`visitor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_analytics_visit_event_time` ON `analytics_visit_event` (`created_at`);
--> statement-breakpoint
INSERT OR IGNORE INTO `permission` (`id`, `code`, `resource`, `action`, `title`)
VALUES ('operations-journey-read', 'admin.operations.journey-read', 'operations', 'journey-read', 'Read visitor journeys');
--> statement-breakpoint
INSERT OR IGNORE INTO `role_permission` (`id`, `role_id`, `permission_id`)
SELECT 'operations-journey-read-admin', r.`id`, p.`id`
FROM `role` r
JOIN `permission` p ON p.`code` = 'admin.operations.journey-read'
WHERE r.`name` = 'admin'
  AND EXISTS (
    SELECT 1 FROM `role_permission` rp
    JOIN `permission` old ON old.`id` = rp.`permission_id`
    WHERE rp.`role_id` = r.`id` AND rp.`deleted_at` IS NULL
      AND old.`code` = 'admin.operations.read'
  )
  AND NOT EXISTS (
    SELECT 1 FROM `role_permission` rp
    WHERE rp.`role_id` = r.`id` AND rp.`permission_id` = p.`id`
  );
