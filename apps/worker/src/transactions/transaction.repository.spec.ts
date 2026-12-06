import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionRepository } from './transaction.repository.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('TransactionRepository', () => {
  const transactionId = 'transaction-123';

  const transactionUpdate = vi.fn();
  const transactionUpdateMany = vi.fn();
  const queryRaw = vi.fn();
  const transactionFindMany = vi.fn();

  const tx = {
    $queryRaw: queryRaw,
    transaction: {
      update: transactionUpdate,
    },
  };

  const prismaMock = {
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    transaction: {
      updateMany: transactionUpdateMany,
      findMany: transactionFindMany,
    },
  };

  let repository: TransactionRepository;

  beforeEach(() => {
    vi.clearAllMocks();

    repository = new TransactionRepository(prismaMock as unknown as PrismaService);
  });

  describe('claimForProcessing', () => {
    it('should claim a pending transaction', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PENDING',
          attempts: 0,
          processingToken: null,
          processingExpiresAt: null,
        },
      ]);

      transactionUpdate.mockResolvedValue({});

      const result = await repository.claimForProcessing(transactionId);

      expect(result.outcome).toBe('CLAIMED');

      if (result.outcome !== 'CLAIMED') {
        throw new Error('Expected transaction to be claimed');
      }

      expect(result.token).toEqual(expect.any(String));

      expect(transactionUpdate).toHaveBeenCalledWith({
        where: { id: transactionId },
        data: {
          status: 'PROCESSING',
          processingToken: result.token,
          processingExpiresAt: expect.any(Date),
          attempts: { increment: 1 },
          lastError: null,
        },
      });

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
    });

    it('should return BUSY for an active processing lease', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PROCESSING',
          attempts: 1,
          processingToken: 'existing-token',
          processingExpiresAt: new Date(Date.now() + 60_000),
        },
      ]);

      const result = await repository.claimForProcessing(transactionId);

      expect(result).toEqual({ outcome: 'BUSY' });
      expect(transactionUpdate).not.toHaveBeenCalled();
    });

    it('should return BUSY when the final attempt has an active lease', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PROCESSING',
          attempts: 3,
          processingToken: 'active-token',
          processingExpiresAt: new Date(Date.now() + 60_000),
        },
      ]);

      const result = await repository.claimForProcessing(transactionId);

      expect(result).toEqual({ outcome: 'BUSY' });
      expect(transactionUpdate).not.toHaveBeenCalled();
    });

    it('should reclaim an expired processing lease', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PROCESSING',
          attempts: 1,
          processingToken: 'expired-token',
          processingExpiresAt: new Date(Date.now() - 60_000),
        },
      ]);

      transactionUpdate.mockResolvedValue({});

      const result = await repository.claimForProcessing(transactionId);

      expect(result.outcome).toBe('CLAIMED');
      expect(transactionUpdate).toHaveBeenCalledOnce();

      if (result.outcome === 'CLAIMED') {
        expect(result.token).not.toBe('expired-token');
      }
    });

    it('should mark a transaction as FAILED when attempts are exhausted', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PENDING',
          attempts: 3,
          processingToken: null,
          processingExpiresAt: null,
        },
      ]);

      transactionUpdate.mockResolvedValue({});

      const result = await repository.claimForProcessing(transactionId);

      expect(result).toEqual({ outcome: 'EXHAUSTED' });

      expect(transactionUpdate).toHaveBeenCalledWith({
        where: { id: transactionId },
        data: {
          status: 'FAILED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Maximum processing attempts exceeded',
        },
      });

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
    });

    it('should mark an expired third attempt as FAILED', async () => {
      queryRaw.mockResolvedValue([
        {
          id: transactionId,
          status: 'PROCESSING',
          attempts: 3,
          processingToken: 'expired-token',
          processingExpiresAt: new Date(Date.now() - 60_000),
        },
      ]);

      transactionUpdate.mockResolvedValue({});

      const result = await repository.claimForProcessing(transactionId);

      expect(result).toEqual({ outcome: 'EXHAUSTED' });

      expect(transactionUpdate).toHaveBeenCalledWith({
        where: { id: transactionId },
        data: {
          status: 'FAILED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Maximum processing attempts exceeded',
        },
      });
    });

    it.each(['APPROVED', 'REJECTED', 'FAILED'])(
      'should return FINISHED for %s transactions',
      async (status) => {
        queryRaw.mockResolvedValue([
          {
            id: transactionId,
            status,
            attempts: 1,
            processingToken: null,
            processingExpiresAt: null,
          },
        ]);

        const result = await repository.claimForProcessing(transactionId);

        expect(result).toEqual({ outcome: 'FINISHED' });
        expect(transactionUpdate).not.toHaveBeenCalled();
      },
    );

    it('should return NOT_FOUND when transaction does not exist', async () => {
      queryRaw.mockResolvedValue([]);

      const result = await repository.claimForProcessing(transactionId);

      expect(result).toEqual({ outcome: 'NOT_FOUND' });
      expect(transactionUpdate).not.toHaveBeenCalled();
    });
  });

  describe('completeProcessing', () => {
    it('should complete processing with a valid token', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.completeProcessing(transactionId, 'valid-token', 'APPROVED');

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith({
        where: {
          id: transactionId,
          status: 'PROCESSING',
          processingToken: 'valid-token',
          processingExpiresAt: {
            gt: expect.any(Date),
          },
        },
        data: {
          status: 'APPROVED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: null,
        },
      });
    });

    it('should complete processing with REJECTED status', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.completeProcessing(transactionId, 'valid-token', 'REJECTED');

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
          }),
        }),
      );
    });

    it('should reject completion when no row matches the token and lease', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.completeProcessing(
        transactionId,
        'invalid-token',
        'REJECTED',
      );

      expect(result).toBe(false);
    });
  });

  describe('releaseForRetry', () => {
    it('should release a transaction for retry', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.releaseForRetry(
        transactionId,
        'valid-token',
        'Temporary service failure',
      );

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith({
        where: {
          id: transactionId,
          status: 'PROCESSING',
          processingToken: 'valid-token',
          processingExpiresAt: {
            gt: expect.any(Date),
          },
        },
        data: {
          status: 'PENDING',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Temporary service failure',
        },
      });
    });

    it('should refuse to release a stale reservation', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.releaseForRetry(
        transactionId,
        'stale-token',
        'Temporary failure',
      );

      expect(result).toBe(false);
    });

    it('should truncate long error messages', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const longError = 'X'.repeat(1500);

      const result = await repository.releaseForRetry(transactionId, 'valid-token', longError);

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lastError: 'X'.repeat(1000),
          }),
        }),
      );
    });
  });

  describe('markAsFailed', () => {
    it('should mark a transaction as FAILED', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.markAsFailed(
        transactionId,
        'valid-token',
        'Retry limit exceeded',
      );

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith({
        where: {
          id: transactionId,
          status: 'PROCESSING',
          processingToken: 'valid-token',
          processingExpiresAt: {
            gt: expect.any(Date),
          },
        },
        data: {
          status: 'FAILED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Retry limit exceeded',
        },
      });
    });

    it('should refuse to fail a stale reservation', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.markAsFailed(
        transactionId,
        'stale-token',
        'Retry limit exceeded',
      );

      expect(result).toBe(false);
    });

    it('should truncate long error messages', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const longError = 'X'.repeat(1500);

      const result = await repository.markAsFailed(transactionId, 'valid-token', longError);

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lastError: 'X'.repeat(1000),
          }),
        }),
      );
    });
  });

  describe('findExpiredProcessing', () => {
    it('should find expired processing transactions', async () => {
      const expiredTransactions = [
        {
          id: 'transaction-123',
          attempts: 1,
          processingExpiresAt: new Date(Date.now() - 60_000),
        },
      ];

      vi.mocked(prismaMock.transaction.findMany).mockResolvedValue(expiredTransactions);

      const result = await repository.findExpiredProcessing();

      expect(result).toEqual(expiredTransactions);

      expect(prismaMock.transaction.findMany).toHaveBeenCalledWith({
        where: {
          status: 'PROCESSING',
          processingExpiresAt: {
            lte: expect.any(Date),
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
        take: 50,
      });
    });
  });

  describe('markRecoveryExhausted', () => {
    it('should mark an exhausted pending transaction as FAILED', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.markRecoveryExhausted(transactionId, 'PENDING');

      expect(result).toBe(true);

      expect(transactionUpdateMany).toHaveBeenCalledWith({
        where: {
          id: transactionId,
          status: 'PENDING',
          attempts: { lt: 3 },
          recoveryAttempts: { gte: 2 },
          updatedAt: {
            lte: expect.any(Date),
          },
        },
        data: {
          status: 'FAILED',
          processingToken: null,
          processingExpiresAt: null,
          lastError: 'Maximum recovery attempts exceeded',
        },
      });
    });

    it('should require an expired lease for PROCESSING', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 1 });

      await repository.markRecoveryExhausted(transactionId, 'PROCESSING');

      expect(transactionUpdateMany).toHaveBeenCalledWith({
        where: {
          id: transactionId,
          status: 'PROCESSING',
          attempts: {
            lt: 3,
          },
          recoveryAttempts: {
            gte: 2,
          },
          updatedAt: {
            lte: expect.any(Date),
          },
          processingExpiresAt: {
            lte: expect.any(Date),
          },
        },
        data: expect.objectContaining({
          status: 'FAILED',
        }),
      });
    });

    it('should refuse to fail a transaction that no longer matches', async () => {
      transactionUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.markRecoveryExhausted(transactionId, 'PENDING');

      expect(result).toBe(false);
    });
  });
});
