-- AlterTable
ALTER TABLE `Transaction` ADD COLUMN `recoveryAttempts` INTEGER NOT NULL DEFAULT 0;
