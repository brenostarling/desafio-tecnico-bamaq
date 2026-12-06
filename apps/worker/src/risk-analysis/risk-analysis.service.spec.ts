import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RiskAnalysisService, RiskAnalysisTemporaryError } from './risk-analysis.service.js';

describe('RiskAnalysisService', () => {
  let service: RiskAnalysisService;

  beforeEach(() => {
    service = new RiskAnalysisService();
  });

  it('should approve a normal transaction', async () => {
    const result = await service.analyze({
      customerId: 'customer-123',
      value: '1500.00',
      attempt: 1,
    });

    expect(result).toBe('APPROVED');
  });

  it('should reject a risky transaction', async () => {
    const result = await service.analyze({
      customerId: 'risk-reject',
      value: '1500.00',
      attempt: 1,
    });

    expect(result).toBe('REJECTED');
  });

  it('should fail temporarily on the first attempt', async () => {
    await expect(
      service.analyze({
        customerId: 'risk-transient',
        value: '1500.00',
        attempt: 1,
      }),
    ).rejects.toBeInstanceOf(RiskAnalysisTemporaryError);
  });

  it('should recover on the second attempt', async () => {
    const result = await service.analyze({
      customerId: 'risk-transient',
      value: '1500.00',
      attempt: 2,
    });

    expect(result).toBe('APPROVED');
  });

  it('should fail when the service is unavailable', async () => {
    await expect(
      service.analyze({
        customerId: 'risk-unavailable',
        value: '1500.00',
        attempt: 1,
      }),
    ).rejects.toThrow('Risk analysis service unavailable');
  });

  it('should simulate a timeout error', async () => {
    await expect(
      service.analyze({
        customerId: 'risk-timeout',
        value: '1500.00',
        attempt: 1,
      }),
    ).rejects.toThrow('Risk analysis request timed out');
  });

  it('should complete a slow analysis', async () => {
    vi.useFakeTimers();

    try {
      const analysis = service.analyze({
        customerId: 'risk-slow',
        value: '1500.00',
        attempt: 1,
      });

      const expectation = expect(analysis).resolves.toBe('APPROVED');

      await vi.advanceTimersByTimeAsync(2_000);
      await expectation;
    } finally {
      vi.useRealTimers();
    }
  });
});
