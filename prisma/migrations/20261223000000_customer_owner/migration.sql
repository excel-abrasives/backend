-- D-50: bind customers to a sales executive.
ALTER TABLE `customers` ADD COLUMN `owner_id` CHAR(26) NULL;

CREATE INDEX `customers_owner_id_idx` ON `customers`(`owner_id`);

ALTER TABLE `customers` ADD CONSTRAINT `customers_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing customers are owned by whoever entered them.
UPDATE `customers` SET `owner_id` = `created_by`;

-- Grant the new customers.assign flag to existing MANAGER users.
UPDATE `users` SET `permissions` = JSON_ARRAY_APPEND(`permissions`, '$', 'customers.assign') WHERE `role` = 'MANAGER' AND COALESCE(JSON_CONTAINS(`permissions`, '"customers.assign"'), 0) = 0;
