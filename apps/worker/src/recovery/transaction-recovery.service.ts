import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Queue } from 'bullmq';

import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionRepository } from '../transactions/transaction.repository.js';
import { PROCESS_TRANSACTION_JOB, TRANSACTIONS_QUEUE } from '../queue/queue.constants.js';

const MAX_PROCESSING_ATTEMPTS = 3;
const RECOVERY_INTERVAL_MS = 15_000;

@Injectable()
export class TransactionRecoveryService {
  private readonly logger = new Logger(TransactionRecoveryService.name);

  private isRunning = false;

  constructor(
    private readonly repository: TransactionRepository,
    private readonly prisma: PrismaService,
    @InjectQueue(TRANSACTIONS_QUEUE)
    private readonly queue: Queue,
  ) {}

  @Interval(RECOVERY_INTERVAL_MS)
  async recoverExpiredTransactions(): Promise<void> {
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;

    try {
      const expired = await this.repository.findExpiredProcessing(50);

      for (const transaction of expired) {
        try {
          await this.recoverTransaction(transaction);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);

          this.logger.error(`Recovery failed for transaction ${transaction.id}: ${message}`);
        }
      }

      const pending = await this.repository.findPendingForRecovery(50);

      for (const transaction of pending) {
        try {
          await this.recoverPendingTransaction(transaction);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);

          this.logger.error(`Pending recovery failed for ${transaction.id}: ${message}`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`Recovery scan failed: ${message}`);
    } finally {
      this.isRunning = false;
    }
  }

  private async recoverTransaction(transaction: {
    id: string;
    attempts: number;
    processingExpiresAt: Date | null;
  }): Promise<void> {
    if (!transaction.processingExpiresAt) {
      return;
    }

    const now = new Date();

    if (transaction.attempts >= MAX_PROCESSING_ATTEMPTS) {
      const result = await this.prisma.transaction.updateMany({
        where: {
          id: transaction.id,
          status: 'PROCESSING',
          attempts: {
            gte: MAX_PROCESSING_ATTEMPTS,
          },
          processingExpiresAt: {
            lte: now,
          },
        },
        data: {
          status: 'FAILED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Processing lease expired after maximum attempts',
        },
      });

      if (result.count === 1) {
        this.logger.error(`Transaction ${transaction.id} marked FAILED after lease expiration`);
      }

      return;
    }

    const event = await this.findPublishedEvent(transaction.id);

    if (!event) {
      this.logger.warn(`No published outbox event found for transaction ${transaction.id}`);

      return;
    }

    const job = await this.queue.getJob(event.id);

    if (!job) {
      await this.reserveAndRetry(transaction.id, 'PROCESSING', () => this.createMissingJob(event));

      return;
    }

    const state = await job.getState();

    if (
      state === 'active' ||
      state === 'waiting' ||
      state === 'delayed' ||
      state === 'waiting-children' ||
      state === 'prioritized'
    ) {
      return;
    }

    if (state === 'failed' || state === 'completed') {
      await this.reserveAndRetry(transaction.id, 'PROCESSING', () => job.retry(state));

      return;
    }

    this.logger.warn(`Unexpected job state ${state} for transaction ${transaction.id}`);
  }

  private async recoverPendingTransaction(transaction: {
    id: string;
    attempts: number;
  }): Promise<void> {
    if (transaction.attempts >= MAX_PROCESSING_ATTEMPTS) {
      const result = await this.prisma.transaction.updateMany({
        where: {
          id: transaction.id,
          status: 'PENDING',
          attempts: {
            gte: MAX_PROCESSING_ATTEMPTS,
          },
        },
        data: {
          status: 'FAILED',
          lastError: 'Maximum processing attempts exceeded',
        },
      });

      if (result.count === 1) {
        this.logger.warn(`Pending transaction ${transaction.id} marked FAILED`);
      }

      return;
    }

    const event = await this.findPublishedEvent(transaction.id);

    if (!event) {
      this.logger.warn(`No published outbox event found for pending transaction ${transaction.id}`);

      return;
    }

    const job = await this.queue.getJob(event.id);

    if (!job) {
      await this.reserveAndRetry(transaction.id, 'PENDING', () => this.createMissingJob(event));

      return;
    }

    const state = await job.getState();

    if (state !== 'failed' && state !== 'completed') {
      return;
    }

    const current = await this.prisma.transaction.findUnique({
      where: {
        id: transaction.id,
      },
      select: {
        status: true,
        attempts: true,
      },
    });

    if (current?.status !== 'PENDING' || current.attempts >= MAX_PROCESSING_ATTEMPTS) {
      return;
    }

    await this.reserveAndRetry(transaction.id, 'PENDING', () => job.retry(state));
  }

  private async findPublishedEvent(transactionId: string) {
    return this.prisma.outboxEvent.findFirst({
      where: {
        transactionId,
        eventType: 'TransactionCreated',
        status: 'PUBLISHED',
      },
      orderBy: {
        createdAt: 'asc',
      },
      select: {
        id: true,
        transactionId: true,
        eventType: true,
        eventVersion: true,
      },
    });
  }

  private async createMissingJob(event: {
    id: string;
    transactionId: string;
    eventType: string;
    eventVersion: number;
  }): Promise<void> {
    await this.queue.add(
      PROCESS_TRANSACTION_JOB,
      {
        eventId: event.id,
        transactionId: event.transactionId,
        eventType: event.eventType,
        eventVersion: event.eventVersion,
      },
      {
        jobId: event.id,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5_000,
        },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
  }

  private async reserveAndRetry(
    transactionId: string,
    status: 'PENDING' | 'PROCESSING',
    retry: () => Promise<unknown>,
  ): Promise<boolean> {
    const reserved = await this.repository.reserveRecovery(transactionId, status);

    if (!reserved) {
      const exhausted = await this.repository.markRecoveryExhausted(transactionId, status);

      if (exhausted) {
        this.logger.error(
          `Transaction ${transactionId} marked FAILED: recovery attempts exhausted`,
        );
      } else {
        this.logger.warn(
          `Recovery not reserved for ${transactionId}: state changed or recovery unavailable`,
        );
      }

      return false;
    }

    try {
      await retry();

      this.logger.warn(`Recovery scheduled for transaction ${transactionId}`);

      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`Failed to schedule recovery for ${transactionId}: ${message}`);

      throw error;
    }
  }
}
