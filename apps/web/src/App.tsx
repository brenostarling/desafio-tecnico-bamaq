import { useEffect, useState } from 'react';
import axios from 'axios';

import { CreateTransactionForm } from './components/CreateTransactionForm';
import { TransactionLookup } from './components/TransactionLookup';
import { transactionsService } from './services/transactions.service';

import type {
  CreateTransactionResponse,
  Transaction,
  TransactionStatus,
} from './types/transaction';

const POLLING_INTERVAL_MS = 2_000;

const FINAL_STATUSES: TransactionStatus[] = ['APPROVED', 'REJECTED', 'FAILED'];

interface SelectedTransaction {
  id: string;
  initialStatus?: TransactionStatus;
}

function App() {
  const [selectedTransaction, setSelectedTransaction] = useState<SelectedTransaction | null>(null);

  const [transaction, setTransaction] = useState<Transaction | null>(null);

  const [isLoading, setIsLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);

  function handleCreated(created: CreateTransactionResponse) {
    setTransaction(null);
    setError(null);
    setIsLoading(true);

    setSelectedTransaction({
      id: created.id,
      initialStatus: created.status,
    });
  }

  function handleLookup(id: string) {
    setTransaction(null);
    setError(null);
    setIsLoading(true);

    setSelectedTransaction({
      id,
    });
  }

  useEffect(() => {
    if (!selectedTransaction) {
      return;
    }

    const transactionId = selectedTransaction.id;

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    async function refreshTransaction() {
      try {
        const result = await transactionsService.findById(transactionId);

        if (cancelled) return;

        setTransaction(result);
        setError(null);
        setIsLoading(false);

        if (!FINAL_STATUSES.includes(result.status)) {
          timeoutId = setTimeout(refreshTransaction, POLLING_INTERVAL_MS);
        }
      } catch (error) {
        if (cancelled) return;

        setIsLoading(false);

        if (axios.isAxiosError(error) && error.response?.status === 404) {
          setTransaction(null);
          setError('Transação não encontrada.');
          return;
        }

        setError('Não foi possível consultar a transação.');

        // Continua tentando em caso de falha temporária.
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
  }, [selectedTransaction]);

  const currentStatus = transaction?.status ?? selectedTransaction?.initialStatus;

  const isProcessing = currentStatus === 'PENDING' || currentStatus === 'PROCESSING';

  return (
    <main>
      <header>
        <h1>BAMAQ - Breno Starling</h1>
      </header>

      <CreateTransactionForm onCreated={handleCreated} />

      <TransactionLookup onLookup={handleLookup} />

      {selectedTransaction && (
        <section aria-live="polite">
          <h2>Detalhes da transação</h2>

          <p>
            <strong>ID:</strong> {selectedTransaction.id}
          </p>

          {isLoading && <p>Consultando transação...</p>}

          {currentStatus && (
            <p>
              <strong>Status:</strong> {currentStatus}
            </p>
          )}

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
