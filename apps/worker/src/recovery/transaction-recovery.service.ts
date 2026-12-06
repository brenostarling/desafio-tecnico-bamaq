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

    const event = await this.prisma.outboxEvent.findFirst({
      where: {
        transactionId: transaction.id,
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

    if (!event) {
      this.logger.warn(`No published outbox event found for transaction ${transaction.id}`);
      return;
    }

    const job = await this.queue.getJob(event.id);

    if (!job) {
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

      this.logger.warn(`Missing job recreated for transaction ${transaction.id}`);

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

    if (state === 'failed') {
      await job.retry('failed');

      this.logger.warn(`Failed job retried for transaction ${transaction.id}`);

      return;
    }

    if (state === 'completed') {
      await job.retry('completed');

      this.logger.warn(`Completed job retried for transaction ${transaction.id}`);

      return;
    }

    this.logger.warn(`Unexpected job state ${state} for transaction ${transaction.id}`);
  }
}
