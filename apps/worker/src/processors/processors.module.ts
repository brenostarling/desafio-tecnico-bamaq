import { Module } from '@nestjs/common';

import { QueueModule } from '../queue/queue.module.js';
import { TransactionsModule } from '../transactions/transactions.module.js';
import { RiskAnalysisModule } from '../risk-analysis/risk-analysis.module.js';
import { TransactionProcessor } from './transaction.processor.js';

@Module({
  imports: [QueueModule, TransactionsModule, RiskAnalysisModule],
  providers: [TransactionProcessor],
})
export class ProcessorsModule {}
