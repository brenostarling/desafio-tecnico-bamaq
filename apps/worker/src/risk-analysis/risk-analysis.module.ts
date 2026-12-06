import { Module } from '@nestjs/common';
import { RiskAnalysisService } from './risk-analysis.service.js';

@Module({
  providers: [RiskAnalysisService],
  exports: [RiskAnalysisService],
})
export class RiskAnalysisModule {}
