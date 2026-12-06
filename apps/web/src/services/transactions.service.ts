import { api } from '../lib/api';
import type {
  CreateTransactionRequest,
  CreateTransactionResponse,
  Transaction,
} from '../types/transaction';

export const transactionsService = {
  async create(data: CreateTransactionRequest): Promise<CreateTransactionResponse> {
    const response = await api.post<CreateTransactionResponse>('/transactions', data);

    return response.data;
  },

  async findById(id: string): Promise<Transaction> {
    const response = await api.get<Transaction>(`/transactions/${encodeURIComponent(id)}`);

    return response.data;
  },
};
