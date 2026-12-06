
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class TransactionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(customerId: string, value: string) {
    return this.prisma.$transaction(async (tx) => {
      const transactionId = randomUUID();

      const transaction = await tx.transaction.create({
        data: {
          id: transactionId,
          customerId,
          value,
          status: 'PENDING',
        },
      });

      await tx.outboxEvent.create({
        data: {
          transactionId,
          eventType: 'TransactionCreated',
          eventVersion: 1,
          status: 'PENDING',
          payload: {
            transactionId,
          },
        },
      });

      return transaction;
    });
  }

  async findById(id: string) {
    return this.prisma.transaction.findUnique({
      where: { id },
    });
  }
}
