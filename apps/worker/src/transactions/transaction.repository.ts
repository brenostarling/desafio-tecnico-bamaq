import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

const PROCESSING_LEASE_MS = 120_000;
const MAX_PROCESSING_ATTEMPTS = 3;

interface LockedTransaction {
  id: string;
  status: string;
  attempts: number;
  processingToken: string | null;
  processingExpiresAt: Date | null;
}

export type ClaimResult =
  | {
      outcome: 'CLAIMED';
      token: string;
    }
  | {
      outcome: 'BUSY' | 'FINISHED' | 'NOT_FOUND' | 'EXHAUSTED';
    };

@Injectable()
export class TransactionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async claimForProcessing(transactionId: string): Promise<ClaimResult> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();

      const [transaction] = await tx.$queryRaw<LockedTransaction[]>`
        SELECT
          id,
          status,
          attempts,
          processingToken,
          processingExpiresAt
        FROM \`Transaction\`
        WHERE id = ${transactionId}
        FOR UPDATE
      `;

      if (!transaction) {
        return { outcome: 'NOT_FOUND' };
      }

      if (
        transaction.status === 'APPROVED' ||
        transaction.status === 'REJECTED' ||
        transaction.status === 'FAILED'
      ) {
        return { outcome: 'FINISHED' };
      }

      if (
        transaction.status === 'PROCESSING' &&
        (!transaction.processingExpiresAt || transaction.processingExpiresAt > now)
      ) {
        return { outcome: 'BUSY' };
      }

      if (transaction.attempts >= MAX_PROCESSING_ATTEMPTS) {
        await tx.transaction.update({
          where: { id: transactionId },
          data: {
            status: 'FAILED',
            processingToken: null,
            processingExpiresAt: null,
            lastError: 'Maximum processing attempts exceeded',
          },
        });

        return { outcome: 'EXHAUSTED' };
      }

      const token = randomUUID();

      await tx.transaction.update({
        where: { id: transactionId },
        data: {
          status: 'PROCESSING',
          processingToken: token,
          processingExpiresAt: new Date(now.getTime() + PROCESSING_LEASE_MS),
          attempts: { increment: 1 },
          lastError: null,
        },
      });

      return {
        outcome: 'CLAIMED',
        token,
      };
    });
  }

  async completeProcessing(
    transactionId: string,
    token: string,
    status: 'APPROVED' | 'REJECTED',
  ): Promise<boolean> {
    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        status: 'PROCESSING',
        processingToken: token,
        processingExpiresAt: {
          gt: new Date(),
        },
      },
      data: {
        status,
        processingToken: null,
        processingExpiresAt: null,
        lastError: null,
      },
    });

    return result.count === 1;
  }

  async releaseForRetry(transactionId: string, token: string, error: string): Promise<boolean> {
    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        status: 'PROCESSING',
        processingToken: token,
        processingExpiresAt: {
          gt: new Date(),
        },
      },
      data: {
        status: 'PENDING',
        processingToken: null,
        processingExpiresAt: null,
        lastError: error.slice(0, 1000),
      },
    });

    return result.count === 1;
  }

  async markAsFailed(transactionId: string, token: string, error: string): Promise<boolean> {
    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        status: 'PROCESSING',
        processingToken: token,
        processingExpiresAt: {
          gt: new Date(),
        },
      },
      data: {
        status: 'FAILED',
        processingToken: null,
        processingExpiresAt: null,
        lastError: error.slice(0, 1000),
      },
    });

    return result.count === 1;
  }

  async findExpiredProcessing(limit = 50) {
    const now = new Date();

    return this.prisma.transaction.findMany({
      where: {
        status: 'PROCESSING',
        processingExpiresAt: {
          lte: now,
        },
      },
      select: {
        id: true,
        attempts: true,
        processingExpiresAt: true,
      },
      orderBy: {
        processingExpiresAt: 'asc',
      },
      take: Math.max(1, Math.min(limit, 100)),
    });
  }

  async findPendingForRecovery(limit = 50) {
    const cutoff = new Date(Date.now() - 30_000);

    return this.prisma.transaction.findMany({
      where: {
        status: 'PENDING',
        updatedAt: {
          lte: cutoff,
        },
        outboxEvents: {
          some: {
            status: 'PUBLISHED',
            eventType: 'TransactionCreated',
          },
        },
      },
      select: {
        id: true,
        attempts: true,
      },
      orderBy: {
        updatedAt: 'asc',
      },
      take: Math.max(1, Math.min(limit, 100)),
    });
  }

  async reserveRecovery(transactionId: string, status: 'PENDING' | 'PROCESSING'): Promise<boolean> {
    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        status,
        attempts: {
          lt: 3,
        },
        recoveryAttempts: {
          lt: 2,
        },
        ...(status === 'PROCESSING'
          ? {
              processingExpiresAt: {
                lte: new Date(),
              },
            }
          : {}),
      },
      data: {
        recoveryAttempts: {
          increment: 1,
        },
      },
    });

    return result.count === 1;
  }

  async markRecoveryExhausted(
    transactionId: string,
    status: 'PENDING' | 'PROCESSING',
  ): Promise<boolean> {
    const now = new Date();
    const recoveryCooldown = new Date(now.getTime() - 60_000);

    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        status,
        attempts: {
          lt: 3,
        },
        recoveryAttempts: {
          gte: 2,
        },
        updatedAt: {
          lte: recoveryCooldown,
        },
        ...(status === 'PROCESSING'
          ? {
              processingExpiresAt: {
                lte: now,
              },
            }
          : {}),
      },
      data: {
        status: 'FAILED',
        processingToken: null,
        processingExpiresAt: null,
        lastError: 'Maximum recovery attempts exceeded',
      },
    });

    return result.count === 1;
  }
}
