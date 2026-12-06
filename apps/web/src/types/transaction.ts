export type TransactionStatus = 'PENDING' | 'PROCESSING' | 'APPROVED' | 'REJECTED' | 'FAILED';

export interface CreateTransactionRequest {
  customer_id: string;
  value: number;
}

export interface CreateTransactionResponse {
  id: string;
  status: TransactionStatus;
}

export interface Transaction {
  id: string;
  customer_id: string;
  value: string;
  status: TransactionStatus;
}
