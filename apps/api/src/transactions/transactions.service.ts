
import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransactionsRepository } from './transactions.repository.js';
import { CreateTransactionDto } from './dto/create-transaction.dto.js';

@Injectable()
export class TransactionsService {
  constructor(
    private readonly repository: TransactionsRepository,
  ) {}

  async create(dto: CreateTransactionDto) {
    const transaction = await this.repository.create(
      dto.customer_id,
      dto.value.toString(),
    );

    return {
      id: transaction.id,
      status: transaction.status,
    };
  }

  async findById(id: string) {
    const transaction = await this.repository.findById(id);

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    return {
      id: transaction.id,
      customer_id: transaction.customerId,
      value: transaction.value.toFixed(2),
      status: transaction.status,
    };
  }
}
