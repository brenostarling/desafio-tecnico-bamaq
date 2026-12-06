import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

interface OutboxRow {
  id: string;
}

export interface ClaimedOutboxEvent {
  id: string;
  publicationToken: string;
}

@Injectable()
export class OutboxRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string) {
    return this.prisma.outboxEvent.findUnique({
      where: { id },
    });
  }

  async claimPendingEvents(batchSize = 10): Promise<ClaimedOutboxEvent[]> {
    const limit = Math.max(1, Math.min(batchSize, 100));

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();

      const events = await tx.$queryRaw<OutboxRow[]>`
        SELECT id
        FROM OutboxEvent
        WHERE
          (
            status = 'PENDING'
            AND (
              nextAttemptAt IS NULL
              OR nextAttemptAt <= ${now}
            )
          )
          OR (
            status = 'PUBLISHING'
            AND publicationExpiresAt <= ${now}
          )
        ORDER BY createdAt, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `;

      const claimed: ClaimedOutboxEvent[] = [];

      for (const event of events) {
        const token = randomUUID();

        await tx.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: 'PUBLISHING',
            publicationToken: token,
            publicationExpiresAt: new Date(now.getTime() + 60_000),
            nextAttemptAt: null,
          },
        });

        claimed.push({
          id: event.id,
          publicationToken: token,
        });
      }

      return claimed;
    });
  }

  async markAsPublished(eventId: string, token: string): Promise<boolean> {
    const result = await this.prisma.outboxEvent.updateMany({
      where: {
        id: eventId,
        status: 'PUBLISHING',
        publicationToken: token,
      },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        publicationToken: null,
        publicationExpiresAt: null,
        lastError: null,
      },
    });

    return result.count === 1;
  }

  async scheduleRetry(
    eventId: string,
    token: string,
    error: string,
    delayMs: number,
  ): Promise<boolean> {
    const result = await this.prisma.outboxEvent.updateMany({
      where: {
        id: eventId,
        status: 'PUBLISHING',
        publicationToken: token,
      },
      data: {
        status: 'PENDING',
        attempts: { increment: 1 },
        lastError: error.slice(0, 1000),
        nextAttemptAt: new Date(Date.now() + Math.max(delayMs, 0)),
        publicationToken: null,
        publicationExpiresAt: null,
      },
    });

    return result.count === 1;
  }
}
