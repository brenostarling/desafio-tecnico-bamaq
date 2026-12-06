import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Queue } from 'bullmq';

import { PROCESS_TRANSACTION_JOB, TRANSACTIONS_QUEUE } from '../queue/queue.constants.js';
import { ClaimedOutboxEvent, OutboxRepository } from './outbox.repository.js';

@Injectable()
export class OutboxPublisher {
  private readonly logger = new Logger(OutboxPublisher.name);
  private isRunning = false;

  constructor(
    private readonly repository: OutboxRepository,
    @InjectQueue(TRANSACTIONS_QUEUE)
    private readonly queue: Queue,
  ) {}

  @Interval(2000)
  async publishPendingEvents(): Promise<void> {
    // Evita execução sobreposta na mesma instância.
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;

    try {
      const events = await this.repository.claimPendingEvents(10);

      for (const event of events) {
        await this.publishEvent(event);
      }
    } catch (error) {
      this.logger.error(
        'Failed to process outbox batch',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }

  private async publishEvent(claimed: ClaimedOutboxEvent): Promise<void> {
    const { id, publicationToken } = claimed;

    try {
      const event = await this.repository.findById(id);

      if (!event) {
        throw new Error(`Outbox event ${id} not found`);
      }

      if (event.status !== 'PUBLISHING' || event.publicationToken !== publicationToken) {
        return;
      }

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

      const confirmed = await this.repository.markAsPublished(id, publicationToken);

      if (!confirmed) {
        this.logger.warn(`Publication confirmation lost for event ${id}`);
        return;
      }

      this.logger.log(`Outbox event ${id} published successfully`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`Failed to publish outbox event ${id}: ${message}`);

      const retryScheduled = await this.repository.scheduleRetry(
        id,
        publicationToken,
        message,
        5000,
      );

      if (!retryScheduled) {
        this.logger.warn(`Could not schedule retry for event ${id}; reservation may have expired`);
      }
    }
  }
}
