import { Injectable, Logger } from '@nestjs/common';

export type RiskAnalysisResult = 'APPROVED' | 'REJECTED';

export interface RiskAnalysisInput {
  customerId: string;
  value: string;
  attempt: number;
}

export class RiskAnalysisTemporaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RiskAnalysisTemporaryError';
  }
}

const SIMULATED_DELAY_MS = 200;
const SLOW_DELAY_MS = 2_000;

@Injectable()
export class RiskAnalysisService {
  private readonly logger = new Logger(RiskAnalysisService.name);

  async analyze(input: RiskAnalysisInput): Promise<RiskAnalysisResult> {
    const { customerId, value, attempt } = input;

    this.logger.log(
      `Analyzing risk for customer ${customerId}, value ${value}, attempt ${attempt}`,
    );

    if (customerId === 'risk-slow') {
      await this.delay(SLOW_DELAY_MS);
    } else {
      await this.delay(SIMULATED_DELAY_MS);
    }

    if (customerId === 'risk-unavailable') {
      throw new RiskAnalysisTemporaryError('Risk analysis service unavailable');
    }

    if (customerId === 'risk-transient' && attempt === 1) {
      throw new RiskAnalysisTemporaryError('Temporary communication failure');
    }

    if (customerId === 'risk-timeout') {
      throw new RiskAnalysisTemporaryError('Risk analysis request timed out');
    }

    if (customerId === 'risk-reject') {
      return 'REJECTED';
    }

    return 'APPROVED';
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  }
}
