import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { PrismaModule } from './prisma/prisma.module.js';
import { TransactionsModule } from './transactions/transactions.module.js';
import { RiskAnalysisModule } from './risk-analysis/risk-analysis.module.js';
import { QueueModule } from './queue/queue.module.js';
import { RecoveryModule } from './recovery/recovery.module.js';
import { ProcessorsModule } from './processors/processors.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '../../.env',
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    TransactionsModule,
    RiskAnalysisModule,
    QueueModule,
    RecoveryModule,
    ProcessorsModule,
  ],
})
export class AppModule {}
