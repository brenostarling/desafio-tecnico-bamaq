import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxPublisher } from './outbox.publisher.js';
import { OutboxRepository } from './outbox.repository.js';
import { Queue } from 'bullmq';

describe('OutboxPublisher', () => {
  let publisher: OutboxPublisher;

  const repositoryMock = {
    claimPendingEvents: vi.fn(),
    findById: vi.fn(),
    markAsPublished: vi.fn(),
    scheduleRetry: vi.fn(),
  };

  const queueMock = {
    add: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();

    publisher = new OutboxPublisher(
      repositoryMock as unknown as OutboxRepository,
      queueMock as unknown as Queue,
    );
  });

  it('should publish a pending event successfully', async () => {
    const eventId = 'event-123';
    const publicationToken = 'token-123';

    repositoryMock.claimPendingEvents.mockResolvedValue([{ id: eventId, publicationToken }]);

    repositoryMock.findById.mockResolvedValue({
      id: eventId,
      transactionId: 'transaction-123',
      eventType: 'TransactionCreated',
      eventVersion: 1,
      status: 'PUBLISHING',
      publicationToken,
    });

    queueMock.add.mockResolvedValue({ id: eventId });
    repositoryMock.markAsPublished.mockResolvedValue(true);

    await publisher.publishPendingEvents();

    expect(queueMock.add).toHaveBeenCalledWith(
      'process-transaction',
      {
        eventId: 'event-123',
        transactionId: 'transaction-123',
        eventType: 'TransactionCreated',
        eventVersion: 1,
      },
      {
        jobId: 'event-123',
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5_000,
        },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );

    expect(repositoryMock.markAsPublished).toHaveBeenCalledWith(eventId, publicationToken);

    expect(repositoryMock.scheduleRetry).not.toHaveBeenCalled();
  });

  it('should schedule retry when publishing fails', async () => {
    const eventId = 'event-123';
    const publicationToken = 'token-123';

    repositoryMock.claimPendingEvents.mockResolvedValue([{ id: eventId, publicationToken }]);

    repositoryMock.findById.mockResolvedValue({
      id: eventId,
      transactionId: 'transaction-123',
      eventType: 'TransactionCreated',
      eventVersion: 1,
      status: 'PUBLISHING',
      publicationToken,
    });

    queueMock.add.mockRejectedValue(new Error('Redis unavailable'));

    repositoryMock.scheduleRetry.mockResolvedValue(true);

    await publisher.publishPendingEvents();

    expect(repositoryMock.markAsPublished).not.toHaveBeenCalled();

    expect(repositoryMock.scheduleRetry).toHaveBeenCalledWith(
      eventId,
      publicationToken,
      'Redis unavailable',
      5000,
    );
  });

  it('should do nothing when there are no pending events', async () => {
    repositoryMock.claimPendingEvents.mockResolvedValue([]);

    await publisher.publishPendingEvents();

    expect(repositoryMock.findById).not.toHaveBeenCalled();
    expect(queueMock.add).not.toHaveBeenCalled();
    expect(repositoryMock.markAsPublished).not.toHaveBeenCalled();
  });
});
