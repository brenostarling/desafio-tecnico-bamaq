import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Queue } from 'bullmq';

import { TransactionRecoveryService } from './transaction-recovery.service.js';
import type { TransactionRepository } from '../transactions/transaction.repository.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('TransactionRecoveryService', () => {
  const transactionId = 'transaction-123';
  const eventId = 'event-123';

  const expiredTransaction = {
    id: transactionId,
    attempts: 1,
    processingExpiresAt: new Date(Date.now() - 60_000),
  };

  const repositoryMock = {
    findExpiredProcessing: vi.fn(),
    findPendingForRecovery: vi.fn(),
    reserveRecovery: vi.fn(),
    markRecoveryExhausted: vi.fn(),
  };

  const prismaMock = {
    transaction: {
      updateMany: vi.fn(),
      findUnique: vi.fn(),
    },
    outboxEvent: {
      findFirst: vi.fn(),
    },
  };

  const jobMock = {
    getState: vi.fn(),
    retry: vi.fn(),
  };

  const queueMock = {
    getJob: vi.fn(),
    add: vi.fn(),
  };

  let service: TransactionRecoveryService;

  beforeEach(() => {
    vi.clearAllMocks();

    repositoryMock.findExpiredProcessing.mockResolvedValue([expiredTransaction]);
    repositoryMock.findPendingForRecovery.mockResolvedValue([]);
    repositoryMock.reserveRecovery.mockResolvedValue(true);
    repositoryMock.markRecoveryExhausted.mockResolvedValue(false);

    prismaMock.transaction.updateMany.mockResolvedValue({
      count: 1,
    });

    prismaMock.outboxEvent.findFirst.mockResolvedValue({
      id: eventId,
      transactionId,
      eventType: 'TransactionCreated',
      eventVersion: 1,
    });

    queueMock.getJob.mockResolvedValue(jobMock);
    queueMock.add.mockResolvedValue({});
    jobMock.getState.mockResolvedValue('waiting');
    jobMock.retry.mockResolvedValue(undefined);

    service = new TransactionRecoveryService(
      repositoryMock as unknown as TransactionRepository,
      prismaMock as unknown as PrismaService,
      queueMock as unknown as Queue,
    );
  });

  it('should do nothing when no expired transactions exist', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    await service.recoverExpiredTransactions();

    expect(queueMock.getJob).not.toHaveBeenCalled();
    expect(prismaMock.transaction.updateMany).not.toHaveBeenCalled();
  });

  it('should mark an expired transaction as FAILED after 3 attempts', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([
      {
        ...expiredTransaction,
        attempts: 3,
      },
    ]);

    await service.recoverExpiredTransactions();

    expect(prismaMock.transaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: transactionId,
        status: 'PROCESSING',
        attempts: {
          gte: 3,
        },
        processingExpiresAt: {
          lte: expect.any(Date),
        },
      },
      data: {
        status: 'FAILED',
        processingToken: null,
        processingExpiresAt: null,
        lastError: 'Processing lease expired after maximum attempts',
      },
    });

    expect(queueMock.getJob).not.toHaveBeenCalled();
  });

  it('should not duplicate a waiting job', async () => {
    jobMock.getState.mockResolvedValue('waiting');

    await service.recoverExpiredTransactions();

    expect(jobMock.retry).not.toHaveBeenCalled();
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('should not duplicate an active job', async () => {
    jobMock.getState.mockResolvedValue('active');

    await service.recoverExpiredTransactions();

    expect(jobMock.retry).not.toHaveBeenCalled();
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('should retry a failed job when the processing lease expired', async () => {
    jobMock.getState.mockResolvedValue('failed');

    await service.recoverExpiredTransactions();

    expect(jobMock.retry).toHaveBeenCalledWith('failed');
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('should retry a completed job when the transaction is still processing', async () => {
    jobMock.getState.mockResolvedValue('completed');

    await service.recoverExpiredTransactions();

    expect(jobMock.retry).toHaveBeenCalledWith('completed');
  });

  it('should recreate a missing job', async () => {
    queueMock.getJob.mockResolvedValue(null);

    await service.recoverExpiredTransactions();

    expect(queueMock.add).toHaveBeenCalledWith(
      'process-transaction',
      {
        eventId,
        transactionId,
        eventType: 'TransactionCreated',
        eventVersion: 1,
      },
      {
        jobId: eventId,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5_000,
        },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
  });

  it('should not recreate a job without a published outbox event', async () => {
    prismaMock.outboxEvent.findFirst.mockResolvedValue(null);

    await service.recoverExpiredTransactions();

    expect(queueMock.add).not.toHaveBeenCalled();
    expect(jobMock.retry).not.toHaveBeenCalled();
  });

  it('should recover a failed job for a pending transaction', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    repositoryMock.findPendingForRecovery.mockResolvedValue([
      {
        id: transactionId,
        attempts: 1,
      },
    ]);

    prismaMock.transaction.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
    });

    jobMock.getState.mockResolvedValue('failed');

    await service.recoverExpiredTransactions();

    expect(jobMock.retry).toHaveBeenCalledWith('failed');
    expect(queueMock.add).not.toHaveBeenCalled();
  });

  it('should mark a pending transaction as FAILED after 3 attempts', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    repositoryMock.findPendingForRecovery.mockResolvedValue([
      {
        id: transactionId,
        attempts: 3,
      },
    ]);

    await service.recoverExpiredTransactions();

    expect(prismaMock.transaction.updateMany).toHaveBeenCalledWith({
      where: {
        id: transactionId,
        status: 'PENDING',
        attempts: {
          gte: 3,
        },
      },
      data: {
        status: 'FAILED',
        lastError: 'Maximum processing attempts exceeded',
      },
    });

    expect(jobMock.retry).not.toHaveBeenCalled();
  });

  it('should not retry when recovery reservation is denied', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    repositoryMock.findPendingForRecovery.mockResolvedValue([
      {
        id: transactionId,
        attempts: 1,
      },
    ]);

    prismaMock.transaction.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
    });

    jobMock.getState.mockResolvedValue('failed');
    repositoryMock.reserveRecovery.mockResolvedValue(false);

    await service.recoverExpiredTransactions();

    expect(repositoryMock.reserveRecovery).toHaveBeenCalledWith(transactionId, 'PENDING');

    expect(jobMock.retry).not.toHaveBeenCalled();
  });

  it('should reserve recovery before retrying a failed job', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    repositoryMock.findPendingForRecovery.mockResolvedValue([
      {
        id: transactionId,
        attempts: 1,
      },
    ]);

    prismaMock.transaction.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
    });

    jobMock.getState.mockResolvedValue('failed');

    await service.recoverExpiredTransactions();

    expect(repositoryMock.reserveRecovery).toHaveBeenCalledWith(transactionId, 'PENDING');

    expect(jobMock.retry).toHaveBeenCalledWith('failed');
  });

  it('should mark recovery exhausted when a new reservation is denied', async () => {
    repositoryMock.findExpiredProcessing.mockResolvedValue([]);

    repositoryMock.findPendingForRecovery.mockResolvedValue([
      {
        id: transactionId,
        attempts: 1,
      },
    ]);

    prismaMock.transaction.findUnique.mockResolvedValue({
      status: 'PENDING',
      attempts: 1,
    });

    jobMock.getState.mockResolvedValue('failed');

    repositoryMock.reserveRecovery.mockResolvedValue(false);
    repositoryMock.markRecoveryExhausted.mockResolvedValue(true);

    await service.recoverExpiredTransactions();

    expect(repositoryMock.markRecoveryExhausted).toHaveBeenCalledWith(transactionId, 'PENDING');

    expect(jobMock.retry).not.toHaveBeenCalled();
  });
});
