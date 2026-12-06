import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Queue } from 'bullmq';
import mariadb, { type Connection } from 'mariadb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

const API_URL = 'http://127.0.0.1:3100';
const POLLING_INTERVAL_MS = 500;
const MAX_WAIT_MS = 60_000;

const ROOT_DIR = fileURLToPath(new URL('../../../../', import.meta.url));

const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/replay-transaction.js', import.meta.url));

const ENV_PATH = fileURLToPath(new URL('../../../../.env.integration', import.meta.url));

interface TransactionRow {
  id: string;
  status: string;
  attempts: number;
  updatedAt: Date;
}

interface ReplayResult {
  exitCode: number;
  output: string;
}

let database: Connection;
let queue: Queue;

function validateIntegrationEnvironment(): URL {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }

  const url = new URL(process.env.DATABASE_URL);

  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.port !== '3308' ||
    url.pathname !== '/bamaq_test' ||
    url.username !== 'bamaq_test'
  ) {
    throw new Error('Integration database mismatch');
  }

  if (
    !['localhost', '127.0.0.1'].includes(process.env.REDIS_HOST ?? '') ||
    process.env.REDIS_PORT !== '6380'
  ) {
    throw new Error('Integration Redis mismatch');
  }

  return url;
}

async function runReplay(transactionId: string, confirm = true): Promise<ReplayResult> {
  const args = [`--env-file=${ENV_PATH}`, SCRIPT_PATH, transactionId];

  if (confirm) {
    args.push('--confirm');
  }

  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, args, {
      cwd: ROOT_DIR,
      timeout: 15_000,
      env: {
        ...process.env,
        NODE_ENV: 'test',
      },
    });

    return {
      exitCode: 0,
      output: stdout + stderr,
    };
  } catch (error) {
    const failure = error as Error & {
      code?: number | string;
      stdout?: string;
      stderr?: string;
    };

    return {
      exitCode: typeof failure.code === 'number' ? failure.code : 1,
      output: (failure.stdout ?? '') + (failure.stderr ?? '') + failure.message,
    };
  }
}

async function createTransaction(customerId: string): Promise<string> {
  const response = await fetch(`${API_URL}/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      customer_id: customerId,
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

  const rows = await database.query<TransactionRow[]>('SELECT id FROM `Transaction` WHERE id = ?', [
    created.id,
  ]);

  expect(rows).toHaveLength(1);

  return created.id;
}

async function getTransaction(transactionId: string): Promise<TransactionRow> {
  const rows = await database.query<TransactionRow[]>(
    `SELECT id, status, attempts, updatedAt
     FROM \`Transaction\`
     WHERE id = ?`,
    [transactionId],
  );

  expect(rows).toHaveLength(1);

  return rows[0];
}

async function waitFor(predicate: () => Promise<boolean>, description: string): Promise<void> {
  const deadline = Date.now() + MAX_WAIT_MS;

  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, POLLING_INTERVAL_MS));
  }

  throw new Error(`Timed out waiting for ${description}`);
}

async function waitForStatus(
  transactionId: string,
  expectedStatus: string,
): Promise<TransactionRow> {
  await waitFor(async () => {
    const transaction = await getTransaction(transactionId);
    return transaction.status === expectedStatus;
  }, `transaction ${transactionId} to reach ${expectedStatus}`);

  return getTransaction(transactionId);
}

async function getJobId(transactionId: string): Promise<string> {
  const events = await database.query<Array<{ id: string }>>(
    `SELECT id
     FROM OutboxEvent
     WHERE transactionId = ?
       AND eventType = 'TransactionCreated'
       AND status = 'PUBLISHED'
     ORDER BY createdAt ASC
     LIMIT 1`,
    [transactionId],
  );

  expect(events).toHaveLength(1);

  return events[0].id;
}

describe('Manual Transaction Replay Integration', () => {
  beforeAll(async () => {
    const url = validateIntegrationEnvironment();

    database = await mariadb.createConnection({
      host: url.hostname,
      port: Number(url.port),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
    });

    queue = new Queue('transactions', {
      connection: {
        host: process.env.REDIS_HOST,
        port: 6380,
      },
    });

    await queue.waitUntilReady();
  });

  afterAll(async () => {
    await queue?.close();
    await database?.end();
  });

  it('should replay a FAILED transaction with a new processing cycle', async () => {
    const transactionId = await createTransaction('risk-unavailable');

    const before = await waitForStatus(transactionId, 'FAILED');

    expect(before.attempts).toBe(3);

    const jobId = await getJobId(transactionId);

    await waitFor(async () => {
      const job = await queue.getJob(jobId);
      return job !== undefined && (await job.getState()) === 'failed';
    }, 'original BullMQ job to fail');

    const originalJob = await queue.getJob(jobId);

    if (!originalJob?.finishedOn) {
      throw new Error('Original job has no finish timestamp');
    }

    const originalFinishedOn = originalJob.finishedOn;
    const originalUpdatedAt = before.updatedAt.getTime();

    const replay = await runReplay(transactionId);

    expect(replay.exitCode).toBe(0);
    expect(replay.output).toContain('Manual replay scheduled successfully.');

    await waitFor(async () => {
      const transaction = await getTransaction(transactionId);

      const job = await queue.getJob(jobId);

      if (!job) {
        return false;
      }

      const state = await job.getState();

      return (
        transaction.status === 'FAILED' &&
        transaction.attempts === 3 &&
        transaction.updatedAt.getTime() > originalUpdatedAt &&
        state === 'failed' &&
        (job.finishedOn ?? 0) > originalFinishedOn
      );
    }, 'a complete second processing cycle');

    const after = await getTransaction(transactionId);

    expect(after.status).toBe('FAILED');
    expect(after.attempts).toBe(3);
    expect(after.updatedAt.getTime()).toBeGreaterThan(originalUpdatedAt);
  }, 90_000);

  it('should reject replay of an APPROVED transaction', async () => {
    const transactionId = await createTransaction('integration-replay-approved');

    const before = await waitForStatus(transactionId, 'APPROVED');

    expect(before.attempts).toBe(1);

    const replay = await runReplay(transactionId);

    expect(replay.exitCode).not.toBe(0);
    expect(replay.output).toContain('Manual replay requires FAILED status');

    const after = await getTransaction(transactionId);

    expect(after.status).toBe('APPROVED');
    expect(after.attempts).toBe(1);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it('should reject replay of a nonexistent transaction', async () => {
    const transactionId = randomUUID();

    const replay = await runReplay(transactionId);

    expect(replay.exitCode).not.toBe(0);
    expect(replay.output).toContain('Transaction not found');

    const rows = await database.query<Array<{ id: string }>>(
      'SELECT id FROM `Transaction` WHERE id = ?',
      [transactionId],
    );

    expect(rows).toHaveLength(0);
  });

  it('should require explicit confirmation', async () => {
    const transactionId = randomUUID();

    const replay = await runReplay(transactionId, false);

    expect(replay.exitCode).not.toBe(0);
    expect(replay.output).toContain('Usage: node apps/worker/scripts/replay-transaction.js');
  });
});
