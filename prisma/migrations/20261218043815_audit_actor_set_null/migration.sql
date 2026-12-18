-- AlterForeignKey: audit_log.actor_id -> users.id ON DELETE SET NULL
ALTER TABLE `audit_log` DROP FOREIGN KEY `audit_log_actor_id_fkey`;
ALTER TABLE `audit_log` ADD CONSTRAINT `audit_log_actor_id_fkey` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
