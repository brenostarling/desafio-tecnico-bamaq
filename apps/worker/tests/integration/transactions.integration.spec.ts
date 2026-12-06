import { Queue, QueueEvents } from 'bullmq';
import mariadb from 'mariadb';
import { beforeAll, describe, expect, it } from 'vitest';

const API_URL = 'http://127.0.0.1:3100';
const POLLING_INTERVAL_MS = 500;
const MAX_WAIT_MS = 30_000;

interface TransactionResponse {
  id: string;
  customer_id: string;
  value: string;
  status: string;
}

interface TransactionRow {
  id: string;
  status: string;
  attempts: number;
}

interface OutboxEventRow {
  id: string;
  status: string;
}

function getIntegrationDatabaseUrl(): URL {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const url = new URL(databaseUrl);

  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '3308' ||
    url.pathname !== '/bamaq_test' ||
    url.username !== 'bamaq_test'
  ) {
    throw new Error('Integration database mismatch');
  }

  return url;
}

function getIntegrationRedisConnection() {
  const host = process.env.REDIS_HOST;
  const port = Number(process.env.REDIS_PORT);

  if (!['localhost', '127.0.0.1'].includes(host ?? '') || port !== 6380) {
    throw new Error('Integration Redis mismatch');
  }

  return { host: host!, port };
}

async function waitForFinalStatus(transactionId: string): Promise<TransactionResponse> {
  const deadline = Date.now() + MAX_WAIT_MS;

  while (Date.now() < deadline) {
    const response = await fetch(`${API_URL}/transactions/${transactionId}`);

    expect(response.status).toBe(200);

    const transaction = (await response.json()) as TransactionResponse;

    if (['APPROVED', 'REJECTED', 'FAILED'].includes(transaction.status)) {
      return transaction;
    }

    await new Promise((resolve) => setTimeout(resolve, POLLING_INTERVAL_MS));
  }

  throw new Error(`Transaction ${transactionId} did not finish within ${MAX_WAIT_MS}ms`);
}

async function waitForJobState(queue: Queue, jobId: string, expectedState: string): Promise<void> {
  const deadline = Date.now() + MAX_WAIT_MS;

  while (Date.now() < deadline) {
    const job = await queue.getJob(jobId);

    if (job && (await job.getState()) === expectedState) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, POLLING_INTERVAL_MS));
  }

  throw new Error(`Job ${jobId} did not reach ${expectedState}`);
}

describe('Transactions Integration', () => {
  beforeAll(() => {
    getIntegrationDatabaseUrl();
    getIntegrationRedisConnection();
  });

  it('should create and approve a transaction asynchronously', async () => {
    const response = await fetch(`${API_URL}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        customer_id: 'integration-success',
        value: 1500,
      }),
    });

    expect(response.status).toBe(202);

    const created = (await response.json()) as {
      id: string;
      status: string;
    };

    expect(created.id).toBeTruthy();
    expect(created.status).toBe('PENDING');

    const transaction = await waitForFinalStatus(created.id);

    expect(transaction.status).toBe('APPROVED');
    expect(transaction.customer_id).toBe('integration-success');
    expect(transaction.value).toBe('1500.00');
  });

  it('should ignore a duplicate delivery of a completed transaction', async () => {
    const url = getIntegrationDatabaseUrl();
    const redisConnection = getIntegrationRedisConnection();

    const database = await mariadb.createConnection({
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
    });

    const queue = new Queue('transactions', {
      connection: redisConnection,
    });

    const queueEvents = new QueueEvents('transactions', {
      connection: redisConnection,
    });

    try {
      await queueEvents.waitUntilReady();

      const response = await fetch(`${API_URL}/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          customer_id: 'integration-idempotency',
          value: 1500,
        }),
      });

      expect(response.status).toBe(202);

      const created = (await response.json()) as {
        id: string;
        status: string;
      };

      expect(created.status).toBe('PENDING');

      const persisted = await database.query<TransactionRow[]>(
        'SELECT id, status, attempts FROM Transaction WHERE id = ?',
        [created.id],
      );

      expect(persisted).toHaveLength(1);

      const transaction = await waitForFinalStatus(created.id);

      expect(transaction.status).toBe('APPROVED');

      const events = await database.query<OutboxEventRow[]>(
        'SELECT id, status FROM OutboxEvent WHERE transactionId = ?',
        [created.id],
      );

      expect(events).toHaveLength(1);
      expect(events[0].status).toBe('PUBLISHED');

      const eventId = events[0].id;

      await waitForJobState(queue, eventId, 'completed');

      const job = await queue.getJob(eventId);

      if (!job) {
        throw new Error(`BullMQ job ${eventId} not found`);
      }

      const before = await database.query<TransactionRow[]>(
        'SELECT id, status, attempts FROM Transaction WHERE id = ?',
        [created.id],
      );

      expect(before[0].status).toBe('APPROVED');
      expect(before[0].attempts).toBe(1);

      const replayFinished = job.waitUntilFinished(queueEvents, 15_000);

      await job.retry('completed');
      await replayFinished;

      const after = await database.query<TransactionRow[]>(
        'SELECT id, status, attempts FROM Transaction WHERE id = ?',
        [created.id],
      );

      expect(after).toHaveLength(1);
      expect(after[0].status).toBe('APPROVED');
      expect(after[0].attempts).toBe(1);
    } finally {
      await queueEvents.close();
      await queue.close();
      await database.end();
    }
  });

  it('should retry a transient failure and approve on the second attempt', async () => {
    const url = getIntegrationDatabaseUrl();

    const database = await mariadb.createConnection({
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
    });

    try {
      const response = await fetch(`${API_URL}/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          customer_id: 'risk-transient',
          value: 1500,
        }),
      });

      expect(response.status).toBe(202);

      const created = (await response.json()) as {
        id: string;
        status: string;
      };

      expect(created.id).toBeTruthy();
      expect(created.status).toBe('PENDING');

      const transaction = await waitForFinalStatus(created.id);

      expect(transaction.status).toBe('APPROVED');
      expect(transaction.customer_id).toBe('risk-transient');

      const rows = await database.query<TransactionRow[]>(
        'SELECT id, status, attempts FROM Transaction WHERE id = ?',
        [created.id],
      );

      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('APPROVED');
      expect(rows[0].attempts).toBe(2);
    } finally {
      await database.end();
    }
  });
});
