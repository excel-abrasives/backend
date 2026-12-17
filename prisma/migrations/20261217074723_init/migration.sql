-- CreateTable
CREATE TABLE `users` (
    `id` CHAR(26) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `email` VARCHAR(190) NULL,
    `phone` VARCHAR(20) NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `role` ENUM('ADMIN', 'EDITOR', 'SALES_EXEC', 'DISPATCH', 'MANAGER') NOT NULL,
    `permissions` JSON NOT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `must_change_password` BOOLEAN NOT NULL DEFAULT false,
    `last_login_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `users_email_key`(`email`),
    UNIQUE INDEX `users_phone_key`(`phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sessions` (
    `id` CHAR(26) NOT NULL,
    `user_id` CHAR(26) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `ip` VARCHAR(45) NULL,
    `user_agent` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `sessions_token_hash_key`(`token_hash`),
    INDEX `sessions_user_id_idx`(`user_id`),
    INDEX `sessions_expires_at_idx`(`expires_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `refresh_tokens` (
    `id` CHAR(26) NOT NULL,
    `user_id` CHAR(26) NOT NULL,
    `device_id` VARCHAR(120) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `revoked_at` DATETIME(3) NULL,
    `replaced_by_id` CHAR(26) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `refresh_tokens_token_hash_key`(`token_hash`),
    INDEX `refresh_tokens_user_id_device_id_idx`(`user_id`, `device_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `devices` (
    `id` CHAR(26) NOT NULL,
    `user_id` CHAR(26) NOT NULL,
    `platform` ENUM('ANDROID') NOT NULL,
    `device_id` VARCHAR(120) NOT NULL,
    `fcm_token` VARCHAR(255) NOT NULL,
    `app_version` VARCHAR(40) NULL,
    `last_seen_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `devices_user_id_fcm_token_key`(`user_id`, `fcm_token`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `idempotency_keys` (
    `key` VARCHAR(80) NOT NULL,
    `user_id` CHAR(26) NOT NULL,
    `endpoint` VARCHAR(160) NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `entity_id` VARCHAR(40) NOT NULL,
    `status_code` SMALLINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `idempotency_keys_user_id_key_key`(`user_id`, `key`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `categories` (
    `id` CHAR(26) NOT NULL,
    `slug` VARCHAR(120) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `short` VARCHAR(120) NOT NULL,
    `blurb` TEXT NOT NULL,
    `sort_index` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `categories_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `products` (
    `id` CHAR(26) NOT NULL,
    `slug` VARCHAR(160) NOT NULL,
    `category_id` CHAR(26) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `tagline` VARCHAR(255) NOT NULL,
    `summary` TEXT NOT NULL,
    `intro` JSON NOT NULL,
    `highlights` JSON NOT NULL,
    `facts` JSON NOT NULL,
    `applications` JSON NOT NULL,
    `image` VARCHAR(255) NOT NULL,
    `image_tone` VARCHAR(20) NULL,
    `alt_image` VARCHAR(255) NULL,
    `close_note` TEXT NULL,
    `seo_title` VARCHAR(200) NULL,
    `seo_description` VARCHAR(320) NULL,
    `sort_index` INTEGER NOT NULL,
    `on_site` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `products_slug_key`(`slug`),
    INDEX `products_category_id_sort_index_idx`(`category_id`, `sort_index`),
    INDEX `products_on_site_idx`(`on_site`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_variants` (
    `id` CHAR(26) NOT NULL,
    `product_id` CHAR(26) NOT NULL,
    `variant_key` VARCHAR(80) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `group` VARCHAR(80) NULL,
    `description` TEXT NOT NULL,
    `features` JSON NOT NULL,
    `image` VARCHAR(255) NULL,
    `note` TEXT NULL,
    `sort_index` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `product_variants_product_id_variant_key_key`(`product_id`, `variant_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `variant_spec_groups` (
    `id` CHAR(26) NOT NULL,
    `variant_id` CHAR(26) NOT NULL,
    `title` VARCHAR(160) NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `variant_spec_rows` (
    `id` CHAR(26) NOT NULL,
    `group_id` CHAR(26) NOT NULL,
    `label` VARCHAR(160) NOT NULL,
    `value` TEXT NOT NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `variant_spec_tables` (
    `id` CHAR(26) NOT NULL,
    `variant_id` CHAR(26) NOT NULL,
    `title` VARCHAR(160) NULL,
    `columns` JSON NOT NULL,
    `rows` JSON NOT NULL,
    `note` TEXT NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `product_images` (
    `id` CHAR(26) NOT NULL,
    `product_id` CHAR(26) NOT NULL,
    `url` VARCHAR(255) NOT NULL,
    `alt` VARCHAR(255) NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `industries` (
    `id` CHAR(26) NOT NULL,
    `slug` VARCHAR(120) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `description` TEXT NOT NULL,
    `image` VARCHAR(255) NULL,
    `sort_index` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `industries_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `industry_products` (
    `industry_id` CHAR(26) NOT NULL,
    `product_id` CHAR(26) NOT NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`industry_id`, `product_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pages` (
    `id` CHAR(26) NOT NULL,
    `slug` VARCHAR(160) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `seo_title` VARCHAR(200) NULL,
    `seo_description` VARCHAR(320) NULL,
    `is_published` BOOLEAN NOT NULL DEFAULT false,
    `updated_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `pages_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `redirects` (
    `id` CHAR(26) NOT NULL,
    `from_path` VARCHAR(255) NOT NULL,
    `to_path` VARCHAR(255) NOT NULL,
    `status_code` SMALLINT NOT NULL DEFAULT 301,
    `note` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `redirects_from_path_key`(`from_path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `enquiries` (
    `id` CHAR(26) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `company` VARCHAR(160) NULL,
    `phone` VARCHAR(20) NOT NULL,
    `email` VARCHAR(190) NULL,
    `product_id` CHAR(26) NULL,
    `message` TEXT NOT NULL,
    `status` ENUM('NEW', 'READ', 'CLOSED') NOT NULL DEFAULT 'NEW',
    `source_page` VARCHAR(255) NULL,
    `ip_hash` CHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `enquiries_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `settings` (
    `key` VARCHAR(80) NOT NULL,
    `value` JSON NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `customers` (
    `id` CHAR(26) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `contact_person` VARCHAR(120) NULL,
    `mobile` VARCHAR(20) NOT NULL,
    `email` VARCHAR(190) NULL,
    `billing_address` TEXT NOT NULL,
    `gstin` VARCHAR(20) NULL,
    `state_code` VARCHAR(4) NULL,
    `dispatch_rule` ENUM('FULL', 'ADVANCE', 'CREDIT') NOT NULL DEFAULT 'ADVANCE',
    `advance_pct_default` DECIMAL(5, 2) NULL,
    `credit_limit` DECIMAL(12, 2) NULL,
    `credit_days` INTEGER NULL,
    `notes` TEXT NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `created_by` CHAR(26) NOT NULL,
    `idempotency_key` VARCHAR(80) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `customers_idempotency_key_key`(`idempotency_key`),
    INDEX `customers_name_idx`(`name`),
    INDEX `customers_mobile_idx`(`mobile`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `proformas` (
    `id` CHAR(26) NOT NULL,
    `pi_no` VARCHAR(40) NULL,
    `fiscal_year` VARCHAR(9) NULL,
    `customer_id` CHAR(26) NOT NULL,
    `status` ENUM('DRAFT', 'ISSUED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `revision_no` INTEGER NOT NULL DEFAULT 0,
    `dispatch_rule` ENUM('FULL', 'ADVANCE', 'CREDIT') NOT NULL,
    `required_advance_pct` DECIMAL(5, 2) NULL,
    `subtotal` DECIMAL(12, 2) NOT NULL,
    `discount_total` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `tax_total` DECIMAL(12, 2) NOT NULL,
    `total` DECIMAL(12, 2) NOT NULL,
    `notes` TEXT NULL,
    `terms` TEXT NULL,
    `share_token` VARCHAR(64) NULL,
    `created_by` CHAR(26) NOT NULL,
    `issued_at` DATETIME(3) NULL,
    `cancelled_at` DATETIME(3) NULL,
    `cancel_reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `proformas_pi_no_key`(`pi_no`),
    UNIQUE INDEX `proformas_share_token_key`(`share_token`),
    INDEX `proformas_customer_id_created_at_idx`(`customer_id`, `created_at`),
    INDEX `proformas_status_issued_at_idx`(`status`, `issued_at`),
    INDEX `proformas_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `proforma_items` (
    `id` CHAR(26) NOT NULL,
    `proforma_id` CHAR(26) NOT NULL,
    `product_id` CHAR(26) NOT NULL,
    `variant_id` CHAR(26) NULL,
    `item_name` VARCHAR(200) NOT NULL,
    `spec` JSON NOT NULL,
    `qty` DECIMAL(12, 3) NOT NULL,
    `unit` VARCHAR(12) NOT NULL,
    `rate` DECIMAL(12, 2) NOT NULL,
    `tax_pct` DECIMAL(5, 2) NOT NULL,
    `line_total` DECIMAL(12, 2) NOT NULL,
    `sort_index` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `proforma_revisions` (
    `id` CHAR(26) NOT NULL,
    `proforma_id` CHAR(26) NOT NULL,
    `revision_no` INTEGER NOT NULL,
    `snapshot` JSON NOT NULL,
    `reason` TEXT NULL,
    `created_by` CHAR(26) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `payments` (
    `id` CHAR(26) NOT NULL,
    `proforma_id` CHAR(26) NOT NULL,
    `customer_id` CHAR(26) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `mode` ENUM('UPI', 'NEFT', 'RTGS', 'CASH', 'CHEQUE') NOT NULL,
    `reference` VARCHAR(120) NULL,
    `paid_on` DATE NOT NULL,
    `source` ENUM('EXEC', 'CUSTOMER_LINK') NOT NULL,
    `status` ENUM('CLAIMED', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'CLAIMED',
    `created_by` CHAR(26) NULL,
    `approved_by` CHAR(26) NULL,
    `decided_at` DATETIME(3) NULL,
    `rejection_reason` TEXT NULL,
    `idempotency_key` VARCHAR(80) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `payments_idempotency_key_key`(`idempotency_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `dispatch_entries` (
    `id` CHAR(26) NOT NULL,
    `proforma_id` CHAR(26) NOT NULL,
    `dispatched_at` DATETIME(3) NOT NULL,
    `dispatch_ref` VARCHAR(120) NOT NULL,
    `transport` VARCHAR(120) NULL,
    `notes` TEXT NULL,
    `marked_by` CHAR(26) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `dispatch_entries_proforma_id_key`(`proforma_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `shares` (
    `id` CHAR(26) NOT NULL,
    `proforma_id` CHAR(26) NOT NULL,
    `channel` ENUM('WHATSAPP', 'EMAIL') NOT NULL,
    `recipient` VARCHAR(190) NOT NULL,
    `sent_by` CHAR(26) NOT NULL,
    `sent_at` DATETIME(3) NOT NULL,
    `meta` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ledger_adjustments` (
    `id` CHAR(26) NOT NULL,
    `customer_id` CHAR(26) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `reason` TEXT NOT NULL,
    `entry_date` DATE NOT NULL,
    `created_by` CHAR(26) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `visits` (
    `id` CHAR(26) NOT NULL,
    `exec_id` CHAR(26) NOT NULL,
    `customer_id` CHAR(26) NULL,
    `place_name` VARCHAR(160) NOT NULL,
    `lat` DECIMAL(10, 7) NOT NULL,
    `lng` DECIMAL(10, 7) NOT NULL,
    `accuracy_m` DECIMAL(8, 2) NULL,
    `notes` TEXT NULL,
    `checked_in_at` DATETIME(3) NOT NULL,
    `checked_out_at` DATETIME(3) NULL,
    `received_at` DATETIME(3) NOT NULL,
    `idempotency_key` VARCHAR(80) NULL,

    UNIQUE INDEX `visits_idempotency_key_key`(`idempotency_key`),
    INDEX `visits_exec_id_checked_in_at_idx`(`exec_id`, `checked_in_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `visit_photos` (
    `id` CHAR(26) NOT NULL,
    `visit_id` CHAR(26) NOT NULL,
    `exec_id` CHAR(26) NOT NULL,
    `storage_key` VARCHAR(255) NOT NULL,
    `taken_at_device` DATETIME(3) NOT NULL,
    `lat` DECIMAL(10, 7) NOT NULL,
    `lng` DECIMAL(10, 7) NOT NULL,
    `accuracy_m` DECIMAL(8, 2) NULL,
    `device_id` VARCHAR(80) NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `bytes` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `received_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `visit_photos_storage_key_key`(`storage_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `notifications` (
    `id` CHAR(26) NOT NULL,
    `user_id` CHAR(26) NOT NULL,
    `type` VARCHAR(60) NOT NULL,
    `title` VARCHAR(160) NOT NULL,
    `body` TEXT NOT NULL,
    `entity_type` VARCHAR(40) NULL,
    `entity_id` CHAR(26) NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_user_id_read_at_idx`(`user_id`, `read_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_log` (
    `id` CHAR(26) NOT NULL,
    `actor_id` CHAR(26) NULL,
    `actor_name` VARCHAR(120) NOT NULL,
    `actor_role` VARCHAR(20) NULL,
    `action` VARCHAR(80) NOT NULL,
    `entity_type` VARCHAR(40) NOT NULL,
    `entity_id` CHAR(26) NULL,
    `meta` JSON NULL,
    `ip` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_log_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    INDEX `audit_log_actor_id_created_at_idx`(`actor_id`, `created_at`),
    INDEX `audit_log_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `pi_counters` (
    `fiscal_year` VARCHAR(9) NOT NULL,
    `last_no` INTEGER NOT NULL,

    PRIMARY KEY (`fiscal_year`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `refresh_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `devices` ADD CONSTRAINT `devices_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `idempotency_keys` ADD CONSTRAINT `idempotency_keys_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_category_id_fkey` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_variants` ADD CONSTRAINT `product_variants_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `variant_spec_groups` ADD CONSTRAINT `variant_spec_groups_variant_id_fkey` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `variant_spec_rows` ADD CONSTRAINT `variant_spec_rows_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `variant_spec_groups`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `variant_spec_tables` ADD CONSTRAINT `variant_spec_tables_variant_id_fkey` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `industry_products` ADD CONSTRAINT `industry_products_industry_id_fkey` FOREIGN KEY (`industry_id`) REFERENCES `industries`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `industry_products` ADD CONSTRAINT `industry_products_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `enquiries` ADD CONSTRAINT `enquiries_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `customers` ADD CONSTRAINT `customers_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proformas` ADD CONSTRAINT `proformas_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proformas` ADD CONSTRAINT `proformas_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proforma_items` ADD CONSTRAINT `proforma_items_proforma_id_fkey` FOREIGN KEY (`proforma_id`) REFERENCES `proformas`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proforma_items` ADD CONSTRAINT `proforma_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proforma_items` ADD CONSTRAINT `proforma_items_variant_id_fkey` FOREIGN KEY (`variant_id`) REFERENCES `product_variants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proforma_revisions` ADD CONSTRAINT `proforma_revisions_proforma_id_fkey` FOREIGN KEY (`proforma_id`) REFERENCES `proformas`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `proforma_revisions` ADD CONSTRAINT `proforma_revisions_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_proforma_id_fkey` FOREIGN KEY (`proforma_id`) REFERENCES `proformas`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_approved_by_fkey` FOREIGN KEY (`approved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_entries` ADD CONSTRAINT `dispatch_entries_proforma_id_fkey` FOREIGN KEY (`proforma_id`) REFERENCES `proformas`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dispatch_entries` ADD CONSTRAINT `dispatch_entries_marked_by_fkey` FOREIGN KEY (`marked_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shares` ADD CONSTRAINT `shares_proforma_id_fkey` FOREIGN KEY (`proforma_id`) REFERENCES `proformas`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `shares` ADD CONSTRAINT `shares_sent_by_fkey` FOREIGN KEY (`sent_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_adjustments` ADD CONSTRAINT `ledger_adjustments_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ledger_adjustments` ADD CONSTRAINT `ledger_adjustments_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visits` ADD CONSTRAINT `visits_exec_id_fkey` FOREIGN KEY (`exec_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visits` ADD CONSTRAINT `visits_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visit_photos` ADD CONSTRAINT `visit_photos_visit_id_fkey` FOREIGN KEY (`visit_id`) REFERENCES `visits`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `visit_photos` ADD CONSTRAINT `visit_photos_exec_id_fkey` FOREIGN KEY (`exec_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_log` ADD CONSTRAINT `audit_log_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
