import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module.js';
import { TransactionsModule } from '../transactions/transactions.module.js';
import { TransactionRecoveryService } from './transaction-recovery.service.js';

@Module({
  imports: [QueueModule, TransactionsModule],
  providers: [TransactionRecoveryService],
})
export class RecoveryModule {}
