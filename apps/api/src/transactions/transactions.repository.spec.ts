
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionsRepository } from './transactions.repository.js';
import { PrismaService } from '../prisma/prisma.service.js';

describe('TransactionsRepository', () => {
  const transactionCreate = vi.fn();
  const outboxCreate = vi.fn();
  const findUnique = vi.fn();

  const txMock = {
    transaction: {
      create: transactionCreate,
    },
    outboxEvent: {
      create: outboxCreate,
    },
  };

  const prismaMock = {
    $transaction: vi.fn(),
    transaction: {
      findUnique,
    },
  };

  let repository: TransactionsRepository;

  beforeEach(() => {
    vi.resetAllMocks();

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof txMock) => Promise<unknown>) => {
        return callback(txMock);
      },
    );

    repository = new TransactionsRepository(
      prismaMock as unknown as PrismaService,
    );
  });

  it('should create a transaction and an outbox event atomically', async () => {
    transactionCreate.mockResolvedValue({
      id: 'transaction-123',
      customerId: '123',
      value: '1500',
      status: 'PENDING',
    });

    outboxCreate.mockResolvedValue({
      id: 'event-123',
    });

    const result = await repository.create('123', '1500');

    expect(prismaMock.$transaction).toHaveBeenCalledOnce();

    expect(transactionCreate).toHaveBeenCalledWith({
      data: {
        id: expect.any(String),
        customerId: '123',
        value: '1500',
        status: 'PENDING',
      },
    });

    expect(outboxCreate).toHaveBeenCalledWith({
      data: {
        transactionId: expect.any(String),
        eventType: 'TransactionCreated',
        eventVersion: 1,
        status: 'PENDING',
        payload: {
          transactionId: expect.any(String),
        },
      },
    });

    expect(result.status).toBe('PENDING');

    const createdTransactionId =
      transactionCreate.mock.calls[0][0].data.id;

    const outboxTransactionId =
      outboxCreate.mock.calls[0][0].data.transactionId;

    expect(createdTransactionId).toBe(outboxTransactionId);
  });

  it('should propagate an error when outbox creation fails', async () => {
    transactionCreate.mockResolvedValue({
      id: 'transaction-123',
      status: 'PENDING',
    });

    outboxCreate.mockRejectedValue(
      new Error('Outbox insertion failed'),
    );

    await expect(
      repository.create('123', '1500'),
    ).rejects.toThrow('Outbox insertion failed');
  });

  it('should find a transaction by ID', async () => {
    findUnique.mockResolvedValue({
      id: 'transaction-123',
      status: 'PENDING',
    });

    const result = await repository.findById('transaction-123');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'transaction-123' },
    });

    expect(result?.status).toBe('PENDING');
  });
});
