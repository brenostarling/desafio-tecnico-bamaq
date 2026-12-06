import { Queue } from 'bullmq';

const eventId = process.argv[2];

if (!eventId) {
  console.error('Usage: node apps/worker/scripts/test-idempotency.js <eventId>');
  process.exit(1);
}

const queue = new Queue('transactions', {
  connection: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
  },
});

try {
  const job = await queue.getJob(eventId);

  if (!job) {
    throw new Error(`Job ${eventId} não encontrado no Redis`);
  }

  const state = await job.getState();

  if (state !== 'completed') {
    throw new Error(`Job deve ser concluído antes de reprocessar. Estado atual: ${state}`);
  }

  console.log(`Job: ${job.id}`);
  console.log(`Transaction: ${job.data.transactionId}`);
  console.log(`Estado anterior: ${state}`);

  await job.retry('completed');

  console.log('Reenvio duplicado agendado com sucesso.');
  console.log('Verifique os logs do Worker e os tentativas de transação no MySQL.');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await queue.close();
}
