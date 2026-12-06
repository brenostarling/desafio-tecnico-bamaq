import { useEffect, useState } from 'react';

import { CreateTransactionForm } from './components/CreateTransactionForm';
import { transactionsService } from './services/transactions.service';
import type {
  CreateTransactionResponse,
  Transaction,
  TransactionStatus,
} from './types/transaction';

const POLLING_INTERVAL_MS = 2_000;

const FINAL_STATUSES: TransactionStatus[] = ['APPROVED', 'REJECTED', 'FAILED'];

function App() {
  const [createdTransaction, setCreatedTransaction] = useState<CreateTransactionResponse | null>(
    null,
  );

  const [transaction, setTransaction] = useState<Transaction | null>(null);

  const [error, setError] = useState<string | null>(null);

  function handleCreated(created: CreateTransactionResponse) {
    setTransaction(null);
    setError(null);
    setCreatedTransaction(created);
  }

  useEffect(() => {
    if (!createdTransaction) {
      return;
    }

    const transactionId = createdTransaction.id;
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    async function refreshTransaction() {
      try {
        const result = await transactionsService.findById(transactionId);

        if (cancelled) return;

        setTransaction(result);
        setError(null);

        if (!FINAL_STATUSES.includes(result.status)) {
          timeoutId = setTimeout(refreshTransaction, POLLING_INTERVAL_MS);
        }
      } catch {
        if (cancelled) return;

        setError('Não foi possível atualizar o status.');

        timeoutId = setTimeout(refreshTransaction, POLLING_INTERVAL_MS);
      }
    }

    void refreshTransaction();

    return () => {
      cancelled = true;

      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };
  }, [createdTransaction]);

  const currentStatus = transaction?.status ?? createdTransaction?.status;

  const isProcessing = currentStatus === 'PENDING' || currentStatus === 'PROCESSING';

  return (
    <main>
      <header>
        <h1>BAMAQ - Breno Starling</h1>
      </header>

      <CreateTransactionForm onCreated={handleCreated} />

      {createdTransaction && (
        <section aria-live="polite">
          <h2>Transação</h2>

          <p>
            <strong>ID:</strong> {createdTransaction.id}
          </p>

          <p>
            <strong>Status:</strong> {currentStatus}
          </p>

          {transaction && (
            <>
              <p>
                <strong>Cliente:</strong> {transaction.customer_id}
              </p>

              <p>
                <strong>Valor:</strong>{' '}
                {Number(transaction.value).toLocaleString('pt-BR', {
                  style: 'currency',
                  currency: 'BRL',
                })}
              </p>
            </>
          )}

          {isProcessing && <p>Processando transação...</p>}

          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </main>
  );
}

export default App;
