import { Queue } from 'bullmq';
import mariadb from 'mariadb';

const QUEUE_NAME = 'transactions';
const JOB_NAME = 'process-transaction';

const transactionId = process.argv[2];
const confirmed = process.argv.includes('--confirm');

if (
  !transactionId ||
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(transactionId) ||
  !confirmed
) {
  console.error('Usage: node apps/worker/scripts/replay-transaction.js <transactionId> --confirm');
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required');
}

const url = new URL(process.env.DATABASE_URL);
const redisHost = process.env.REDIS_HOST;
const redisPort = Number(process.env.REDIS_PORT);

const allowedDatabase =
  ['localhost', '127.0.0.1'].includes(url.hostname) &&
  ((url.port === '3308' && url.pathname === '/bamaq_test') ||
    (url.port === '3307' && url.pathname === '/bamaq'));

const allowedRedis =
  ['localhost', '127.0.0.1'].includes(redisHost ?? '') &&
  ((url.port === '3308' && redisPort === 6380) || (url.port === '3307' && redisPort === 6379));

if (process.env.NODE_ENV === 'production' || !allowedDatabase || !allowedRedis) {
  throw new Error('Replay is restricted to the configured local development/test environments');
}

const database = await mariadb.createConnection({
  host: url.hostname,
  port: Number(url.port),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: url.pathname.slice(1),
});

const queue = new Queue(QUEUE_NAME, {
  connection: {
    host: redisHost,
    port: redisPort,
  },
});

try {
  const transactions = await database.query(
    `SELECT id, status, attempts, lastError
     FROM \`Transaction\`
     WHERE id = ?`,
    [transactionId],
  );

  if (transactions.length !== 1) {
    throw new Error('Transaction not found');
  }

  const transaction = transactions[0];

  if (transaction.status !== 'FAILED') {
    throw new Error(`Manual replay requires FAILED status. Current: ${transaction.status}`);
  }

  const events = await database.query(
    `SELECT id, transactionId, eventType, eventVersion
     FROM OutboxEvent
     WHERE transactionId = ?
       AND eventType = 'TransactionCreated'
       AND status = 'PUBLISHED'
     ORDER BY createdAt ASC
     LIMIT 1`,
    [transactionId],
  );

  if (events.length !== 1) {
    throw new Error('A published TransactionCreated event is required');
  }

  const event = events[0];
  const job = await queue.getJob(event.id);
  const state = job ? await job.getState() : 'missing';

  if (state !== 'failed' && state !== 'completed' && state !== 'missing') {
    throw new Error(`Cannot replay job in state ${state}`);
  }

  console.log('Transaction:', transactionId);
  console.log('Previous status:', transaction.status);
  console.log('Previous attempts:', transaction.attempts);
  console.log('Last error:', transaction.lastError);
  console.log('BullMQ state:', state);

  // Atomic conditional update: only one operator can
  // reopen the same FAILED transaction successfully.
  const result = await database.query(
    `UPDATE \`Transaction\`
     SET
       status = 'PENDING',
       attempts = 0,
       recoveryAttempts = 0,
       processingToken = NULL,
       processingExpiresAt = NULL,
       lastError = NULL,
       updatedAt = NOW(3)
     WHERE id = ?
       AND status = 'FAILED'`,
    [transactionId],
  );

  if (Number(result.affectedRows) !== 1) {
    throw new Error('Replay was not reserved; transaction state changed');
  }

  try {
    if (job) {
      await job.retry(state, {
        resetAttemptsMade: true,
      });
    } else {
      await queue.add(
        JOB_NAME,
        {
          eventId: event.id,
          transactionId: event.transactionId,
          eventType: event.eventType,
          eventVersion: event.eventVersion,
        },
        {
          jobId: event.id,
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5_000,
          },
          removeOnComplete: false,
          removeOnFail: false,
        },
      );
    }

    console.log('Manual replay scheduled successfully.');
  } catch (error) {
    console.error('Could not enqueue replay. Transaction remains PENDING.');
    console.error('The existing recovery service can retry a published event.');
    throw error;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await queue.close();
  await database.end();
}
