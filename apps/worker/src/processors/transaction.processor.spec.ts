import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';

import { TransactionProcessor } from './transaction.processor.js';
import type { TransactionRepository } from '../transactions/transaction.repository.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RiskAnalysisService } from '../risk-analysis/risk-analysis.service.js';

describe('TransactionProcessor', () => {
  const transactionId = 'transaction-123';
  const processingToken = 'processing-token-123';

  const repositoryMock = {
    claimForProcessing: vi.fn(),
    completeProcessing: vi.fn(),
    releaseForRetry: vi.fn(),
    markAsFailed: vi.fn(),
  };

  const prismaMock = {
    transaction: {
      findUniqueOrThrow: vi.fn(),
    },
  };

  const riskAnalysisMock = {
    analyze: vi.fn(),
  };

  let processor: TransactionProcessor;

  const createJob = () =>
    ({
      name: 'process-transaction',
      data: {
        eventId: 'event-123',
        transactionId,
        eventType: 'TransactionCreated',
        eventVersion: 1,
      },
      moveToDelayed: vi.fn(),
    }) as unknown as Job;

  beforeEach(() => {
    vi.clearAllMocks();

    processor = new TransactionProcessor(
      repositoryMock as unknown as TransactionRepository,
      prismaMock as unknown as PrismaService,
      riskAnalysisMock as unknown as RiskAnalysisService,
    );

    repositoryMock.claimForProcessing.mockResolvedValue({
      outcome: 'CLAIMED',
      token: processingToken,
    });

    prismaMock.transaction.findUniqueOrThrow.mockResolvedValue({
      id: transactionId,
      customerId: 'customer-123',
      value: {
        toFixed: () => '1500.00',
      },
      attempts: 1,
    });

    repositoryMock.completeProcessing.mockResolvedValue(true);
    repositoryMock.releaseForRetry.mockResolvedValue(true);
    repositoryMock.markAsFailed.mockResolvedValue(true);
  });

  it('should approve a transaction', async () => {
    riskAnalysisMock.analyze.mockResolvedValue('APPROVED');

    await processor.process(createJob());

    expect(repositoryMock.claimForProcessing).toHaveBeenCalledWith(transactionId);

    expect(riskAnalysisMock.analyze).toHaveBeenCalledWith({
      customerId: 'customer-123',
      value: '1500.00',
      attempt: 1,
    });

    expect(repositoryMock.completeProcessing).toHaveBeenCalledWith(
      transactionId,
      processingToken,
      'APPROVED',
    );
  });

  it('should reject a transaction', async () => {
    riskAnalysisMock.analyze.mockResolvedValue('REJECTED');

    await processor.process(createJob());

    expect(repositoryMock.completeProcessing).toHaveBeenCalledWith(
      transactionId,
      processingToken,
      'REJECTED',
    );
  });

  it('should ignore an already finished transaction', async () => {
    repositoryMock.claimForProcessing.mockResolvedValue({
      outcome: 'FINISHED',
    });

    await processor.process(createJob());

    expect(riskAnalysisMock.analyze).not.toHaveBeenCalled();
    expect(repositoryMock.completeProcessing).not.toHaveBeenCalled();
  });

  it('should ignore an exhausted transaction', async () => {
    repositoryMock.claimForProcessing.mockResolvedValue({
      outcome: 'EXHAUSTED',
    });

    await processor.process(createJob());

    expect(riskAnalysisMock.analyze).not.toHaveBeenCalled();
    expect(repositoryMock.completeProcessing).not.toHaveBeenCalled();
  });

  it('should release a transaction after a temporary failure', async () => {
    riskAnalysisMock.analyze.mockRejectedValue(new Error('Risk service unavailable'));

    await expect(processor.process(createJob())).rejects.toThrow('Risk service unavailable');

    expect(repositoryMock.releaseForRetry).toHaveBeenCalledWith(
      transactionId,
      processingToken,
      'Risk service unavailable',
    );

    expect(repositoryMock.markAsFailed).not.toHaveBeenCalled();
  });

  it('should mark FAILED when the attempt limit is reached', async () => {
    prismaMock.transaction.findUniqueOrThrow.mockResolvedValue({
      id: transactionId,
      customerId: 'customer-123',
      value: {
        toFixed: () => '1500.00',
      },
      attempts: 3,
    });

    riskAnalysisMock.analyze.mockRejectedValue(new Error('Risk service unavailable'));

    await expect(processor.process(createJob())).rejects.toThrow('Risk service unavailable');

    expect(repositoryMock.markAsFailed).toHaveBeenCalledWith(
      transactionId,
      processingToken,
      'Risk service unavailable',
    );

    expect(repositoryMock.releaseForRetry).not.toHaveBeenCalled();
  });
});
