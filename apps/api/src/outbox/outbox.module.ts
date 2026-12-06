import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { OutboxPublisher } from './outbox.publisher.js';
import { OutboxRepository } from './outbox.repository.js';

@Module({
  imports: [PrismaModule, QueueModule],
  providers: [OutboxRepository, OutboxPublisher],
})
export class OutboxModule {}
