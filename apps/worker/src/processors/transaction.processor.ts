import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, type Job } from 'bullmq';

import { PrismaService } from '../prisma/prisma.service.js';
import { TransactionRepository } from '../transactions/transaction.repository.js';
import { RiskAnalysisService } from '../risk-analysis/risk-analysis.service.js';
import { PROCESS_TRANSACTION_JOB, TRANSACTIONS_QUEUE } from '../queue/queue.constants.js';

interface ProcessTransactionJob {
  eventId: string;
  transactionId: string;
  eventType: string;
  eventVersion: number;
}

const MAX_PROCESSING_ATTEMPTS = 3;
const BUSY_RETRY_DELAY_MS = 5_000;

@Processor(TRANSACTIONS_QUEUE)
export class TransactionProcessor extends WorkerHost {
  private readonly logger = new Logger(TransactionProcessor.name);

  constructor(
    private readonly repository: TransactionRepository,
    private readonly prisma: PrismaService,
    private readonly riskAnalysis: RiskAnalysisService,
  ) {
    super();
  }

  async process(job: Job<ProcessTransactionJob>, bullmqToken?: string): Promise<void> {
    if (job.name !== PROCESS_TRANSACTION_JOB) {
      throw new Error(`Unsupported job type: ${job.name}`);
    }

    const { transactionId } = job.data;

    this.logger.log(`Processing transaction ${transactionId}`);

    const claim = await this.repository.claimForProcessing(transactionId);

    if (claim.outcome === 'FINISHED') {
      this.logger.log(`Transaction ${transactionId} already finished`);
      return;
    }

    if (claim.outcome === 'EXHAUSTED') {
      this.logger.error(`Transaction ${transactionId} exhausted processing attempts`);
      return;
    }

    if (claim.outcome === 'NOT_FOUND') {
      throw new Error(`Transaction ${transactionId} not found`);
    }

    if (claim.outcome === 'BUSY') {
      if (!bullmqToken) {
        throw new Error(`BullMQ lock token missing for transaction ${transactionId}`);
      }

      this.logger.warn(`Transaction ${transactionId} is busy. Delaying job.`);

      await job.moveToDelayed(Date.now() + BUSY_RETRY_DELAY_MS, bullmqToken);

      throw new DelayedError();
    }

    if (claim.outcome !== 'CLAIMED') {
      throw new Error('Unexpected transaction claim outcome');
    }

    const { token } = claim;

    try {
      const transaction = await this.prisma.transaction.findUniqueOrThrow({
        where: { id: transactionId },
      });

      const result = await this.riskAnalysis.analyze({
        customerId: transaction.customerId,
        value: transaction.value.toFixed(2),
        attempt: transaction.attempts,
      });

      const completed = await this.repository.completeProcessing(transactionId, token, result);

      if (!completed) {
        throw new Error(`Processing lease lost for transaction ${transactionId}`);
      }

      this.logger.log(`Transaction ${transactionId} completed with ${result}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      const transaction = await this.prisma.transaction.findUniqueOrThrow({
        where: { id: transactionId },
      });

      if (transaction.attempts >= MAX_PROCESSING_ATTEMPTS) {
        const marked = await this.repository.markAsFailed(transactionId, token, message);

        if (!marked) {
          throw new Error(`Unable to mark transaction ${transactionId} as FAILED`, {
            cause: error,
          });
        }

        this.logger.error(
          `Transaction ${transactionId} failed after ${transaction.attempts} attempts: ${message}`,
        );

        throw error;
      }

      const released = await this.repository.releaseForRetry(transactionId, token, message);

      if (!released) {
        throw new Error(`Unable to release transaction ${transactionId} for retry`, {
          cause: error,
        });
      }

      this.logger.warn(`Transaction ${transactionId} released for retry: ${message}`);

      throw error;
    }
  }
}
