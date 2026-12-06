
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { TransactionsService } from './transactions.service.js';
import { TransactionsRepository } from './transactions.repository.js';

describe('TransactionsService', () => {
  let service: TransactionsService;

  const repositoryMock = {
    create: vi.fn(),
    findById: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();

    service = new TransactionsService(
      repositoryMock as unknown as TransactionsRepository,
    );
  });

  describe('create', () => {
    it('should create a transaction with PENDING status', async () => {
      const transactionId = '550e8400-e29b-41d4-a716-446655440000';

      repositoryMock.create.mockResolvedValue({
        id: transactionId,
        status: 'PENDING',
      });

      const result = await service.create({
        customer_id: '123',
        value: 1500,
      });

      expect(repositoryMock.create).toHaveBeenCalledWith(
        '123',
        '1500',
      );

      expect(result).toEqual({
        id: transactionId,
        status: 'PENDING',
      });
    });
  });

  describe('findById', () => {
    it('should return an existing transaction', async () => {
      const transactionId = '550e8400-e29b-41d4-a716-446655440000';

      repositoryMock.findById.mockResolvedValue({
        id: transactionId,
        customerId: '123',
        value: {
          toFixed: () => '1500.00',
        },
        status: 'APPROVED',
      });

      const result = await service.findById(transactionId);

      expect(repositoryMock.findById).toHaveBeenCalledWith(
        transactionId,
      );

      expect(result).toEqual({
        id: transactionId,
        customer_id: '123',
        value: '1500.00',
        status: 'APPROVED',
      });
    });

    it('should throw NotFoundException when transaction does not exist', async () => {
      repositoryMock.findById.mockResolvedValue(null);

      await expect(
        service.findById('550e8400-e29b-41d4-a716-446655440000'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
