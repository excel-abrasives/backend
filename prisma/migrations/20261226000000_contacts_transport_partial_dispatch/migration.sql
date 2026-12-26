-- Customer contacts, transporters master, partial dispatch.

-- CreateTable
CREATE TABLE `transporters` (
    `id` CHAR(26) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `transporters_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- CreateTable
CREATE TABLE `customer_contacts` (
    `id` CHAR(26) NOT NULL,
    `customer_id` CHAR(26) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `mobile` VARCHAR(20) NOT NULL,
    `email` VARCHAR(190) NULL,
    `sort_index` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `customer_contacts_customer_id_sort_index_idx`(`customer_id`, `sort_index`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- AlterTable
ALTER TABLE `customers` ADD COLUMN `preferred_transport_id` CHAR(26) NULL;

-- AlterTable
ALTER TABLE `dispatch_entries`
    DROP INDEX `dispatch_entries_proforma_id_key`,
    ADD COLUMN `transporter_id` CHAR(26) NULL,
    ADD INDEX `dispatch_entries_proforma_id_idx`(`proforma_id`);

-- CreateTable
CREATE TABLE `dispatch_items` (
    `id` CHAR(26) NOT NULL,
    `dispatch_id` CHAR(26) NOT NULL,
    `proforma_item_id` CHAR(26) NOT NULL,
    `qty` DECIMAL(12, 3) NOT NULL,

    INDEX `dispatch_items_dispatch_id_idx`(`dispatch_id`),
    INDEX `dispatch_items_proforma_item_id_idx`(`proforma_item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_preferred_transport_id_fkey` FOREIGN KEY (`preferred_transport_id`) REFERENCES `transporters`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customer_contacts` ADD CONSTRAINT `customer_contacts_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_entries` ADD CONSTRAINT `dispatch_entries_transporter_id_fkey` FOREIGN KEY (`transporter_id`) REFERENCES `transporters`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_items` ADD CONSTRAINT `dispatch_items_dispatch_id_fkey` FOREIGN KEY (`dispatch_id`) REFERENCES `dispatch_entries`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_items` ADD CONSTRAINT `dispatch_items_proforma_item_id_fkey` FOREIGN KEY (`proforma_item_id`) REFERENCES `proforma_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill (a): distinct non-empty legacy transport names become active transporters.
INSERT INTO `transporters` (`id`, `name`, `is_active`, `created_at`, `updated_at`)
SELECT
    UPPER(SUBSTRING(REPLACE(UUID(), '-', ''), 1, 26)),
    legacy.name,
    true,
    UTC_TIMESTAMP(3),
    UTC_TIMESTAMP(3)
FROM (
    SELECT
        TRIM(`transport`) AS `name`,
        ROW_NUMBER() OVER (
            PARTITION BY LOWER(TRIM(`transport`))
            ORDER BY `created_at` ASC, `id` ASC
        ) AS rn
    FROM `dispatch_entries`
    WHERE `transport` IS NOT NULL AND TRIM(`transport`) <> ''
) AS legacy
WHERE legacy.rn = 1;

-- Backfill (b): link existing dispatch entries to the migrated transporter by trimmed name.
UPDATE `dispatch_entries` de
JOIN `transporters` t ON t.`name` = TRIM(de.`transport`)
SET de.`transporter_id` = t.`id`
WHERE de.`transporter_id` IS NULL
  AND de.`transport` IS NOT NULL
  AND TRIM(de.`transport`) <> '';

-- Backfill (c): legacy contact_person becomes contact 1 for each customer.
INSERT INTO `customer_contacts` (`id`, `customer_id`, `name`, `mobile`, `email`, `sort_index`, `created_at`, `updated_at`)
SELECT
    UPPER(SUBSTRING(REPLACE(UUID(), '-', ''), 1, 26)),
    c.`id`,
    TRIM(c.`contact_person`),
    c.`mobile`,
    c.`email`,
    0,
    UTC_TIMESTAMP(3),
    UTC_TIMESTAMP(3)
FROM `customers` c
WHERE c.`contact_person` IS NOT NULL AND TRIM(c.`contact_person`) <> '';

-- Backfill (d): legacy dispatches were full dispatches — one dispatch_items row per PI line.
INSERT INTO `dispatch_items` (`id`, `dispatch_id`, `proforma_item_id`, `qty`)
SELECT
    UPPER(SUBSTRING(REPLACE(UUID(), '-', ''), 1, 26)),
    de.`id`,
    pi.`id`,
    pi.`qty`
FROM `dispatch_entries` de
JOIN `proforma_items` pi ON pi.`proforma_id` = de.`proforma_id`;

-- Backfill (e): legacy contact_person column is removed last (after c).
ALTER TABLE `customers` DROP COLUMN `contact_person`;
