-- AlterTable
ALTER TABLE `OutboxEvent` ADD COLUMN `nextAttemptAt` DATETIME(3) NULL,
    ADD COLUMN `publicationExpiresAt` DATETIME(3) NULL,
    ADD COLUMN `publicationToken` VARCHAR(36) NULL,
    MODIFY `status` ENUM('PENDING', 'PUBLISHING', 'PUBLISHED') NOT NULL DEFAULT 'PENDING';
