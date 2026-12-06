import { Module } from '@nestjs/common';
import { TransactionRepository } from './transaction.repository.js';

@Module({
  providers: [TransactionRepository],
  exports: [TransactionRepository],
})
export class TransactionsModule {}
