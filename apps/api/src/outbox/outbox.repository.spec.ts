import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutboxRepository } from './outbox.repository.js';

describe('OutboxRepository', () => {
  const queryRaw = vi.fn();
  const outboxUpdate = vi.fn();
  const outboxUpdateMany = vi.fn();

  const txMock = {
    $queryRaw: queryRaw,
    outboxEvent: {
      update: outboxUpdate,
    },
  };

  const prismaMock = {
    $transaction: vi.fn(),
    outboxEvent: {
      updateMany: outboxUpdateMany,
    },
  };

  let repository: OutboxRepository;

  beforeEach(() => {
    vi.resetAllMocks();

    prismaMock.$transaction.mockImplementation(
      async (callback: (tx: typeof txMock) => Promise<unknown>) => {
        return callback(txMock);
      },
    );

    repository = new OutboxRepository(prismaMock as unknown as PrismaService);
  });

  describe('claimPendingEvents', () => {
    it('should claim pending events with unique publication tokens', async () => {
      queryRaw.mockResolvedValue([{ id: 'event-1' }, { id: 'event-2' }]);

      outboxUpdate.mockResolvedValue({});

      const result = await repository.claimPendingEvents(10);

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(queryRaw).toHaveBeenCalledOnce();
      expect(outboxUpdate).toHaveBeenCalledTimes(2);

      expect(result).toHaveLength(2);

      expect(result[0].id).toBe('event-1');
      expect(result[1].id).toBe('event-2');

      expect(result[0].publicationToken).toBeTruthy();
      expect(result[1].publicationToken).toBeTruthy();

      expect(result[0].publicationToken).not.toBe(result[1].publicationToken);

      expect(outboxUpdate).toHaveBeenCalledWith({
        where: { id: 'event-1' },
        data: expect.objectContaining({
          status: 'PUBLISHING',
          publicationToken: result[0].publicationToken,
          publicationExpiresAt: expect.any(Date),
          nextAttemptAt: null,
        }),
      });
    });

    it('should return an empty array when no events are available', async () => {
      queryRaw.mockResolvedValue([]);

      const result = await repository.claimPendingEvents();

      expect(result).toEqual([]);
      expect(outboxUpdate).not.toHaveBeenCalled();
    });

    it('should limit the requested batch size to 100', async () => {
      queryRaw.mockResolvedValue([]);

      await repository.claimPendingEvents(500);

      const queryArguments = queryRaw.mock.calls[0];

      expect(queryArguments).toBeDefined();

      // Prisma's tagged SQL template receives the
      // interpolated values as additional arguments.
      expect(queryArguments.at(-1)).toBe(100);
    });
  });

  describe('markAsPublished', () => {
    it('should mark an event as published when token matches', async () => {
      outboxUpdateMany.mockResolvedValue({ count: 1 });

      const result = await repository.markAsPublished('event-1', 'token-1');

      expect(result).toBe(true);

      expect(outboxUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 'event-1',
          status: 'PUBLISHING',
          publicationToken: 'token-1',
        },
        data: expect.objectContaining({
          status: 'PUBLISHED',
          publishedAt: expect.any(Date),
          publicationToken: null,
          publicationExpiresAt: null,
          lastError: null,
        }),
      });
    });

    it('should reject an outdated publication token', async () => {
      outboxUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.markAsPublished('event-1', 'old-token');

      expect(result).toBe(false);
    });
  });

  describe('scheduleRetry', () => {
    it('should schedule retry and increment attempts', async () => {
      outboxUpdateMany.mockResolvedValue({ count: 1 });

      const before = Date.now();

      const result = await repository.scheduleRetry(
        'event-1',
        'token-1',
        'Redis unavailable',
        5000,
      );

      const after = Date.now();

      expect(result).toBe(true);

      expect(outboxUpdateMany).toHaveBeenCalledOnce();

      const argument = outboxUpdateMany.mock.calls[0][0];

      expect(argument.where).toEqual({
        id: 'event-1',
        status: 'PUBLISHING',
        publicationToken: 'token-1',
      });

      expect(argument.data).toEqual(
        expect.objectContaining({
          status: 'PENDING',
          attempts: { increment: 1 },
          lastError: 'Redis unavailable',
          publicationToken: null,
          publicationExpiresAt: null,
        }),
      );

      const retryTime = argument.data.nextAttemptAt.getTime();

      expect(retryTime).toBeGreaterThanOrEqual(before + 5000);

      expect(retryTime).toBeLessThanOrEqual(after + 5000);
    });

    it('should not schedule retry with an outdated token', async () => {
      outboxUpdateMany.mockResolvedValue({ count: 0 });

      const result = await repository.scheduleRetry(
        'event-1',
        'old-token',
        'Redis unavailable',
        5000,
      );

      expect(result).toBe(false);
    });

    it('should truncate long error messages', async () => {
      outboxUpdateMany.mockResolvedValue({ count: 1 });

      await repository.scheduleRetry('event-1', 'token-1', 'A'.repeat(2000), 5000);

      const argument = outboxUpdateMany.mock.calls[0][0];

      expect(argument.data.lastError).toHaveLength(1000);
    });
  });
});
