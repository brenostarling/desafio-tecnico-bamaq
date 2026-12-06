
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateTransactionDto } from './create-transaction.dto.js';

describe('CreateTransactionDto', () => {
  async function validateInput(input: Record<string, unknown>) {
    const dto = plainToInstance(CreateTransactionDto, input);
    return validate(dto);
  }

  it('should accept valid transaction data', async () => {
    const errors = await validateInput({
      customer_id: '123',
      value: 1500.00,
    });

    expect(errors).toHaveLength(0);
  });

  it('should reject negative values', async () => {
    const errors = await validateInput({
      customer_id: '123',
      value: -100,
    });

    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject values with more than 2 decimal places', async () => {
    const errors = await validateInput({
      customer_id: '123',
      value: 1500.123,
    });

    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject an empty customer ID', async () => {
    const errors = await validateInput({
      customer_id: '',
      value: 1500,
    });

    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject a missing customer ID', async () => {
    const errors = await validateInput({
      value: 1500,
    });

    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject a value sent as a string', async () => {
    const errors = await validateInput({
      customer_id: '123',
      value: '1500',
    });

    expect(errors.length).toBeGreaterThan(0);
  });
});
