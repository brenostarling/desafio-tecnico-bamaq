import { useEffect, useState } from 'react';

import { transactionsService } from './services/transactions.service';
import type { Transaction } from './types/transaction';

export default function App() {
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = 'df7b41bc-0199-46d7-b964-a771ca8a3654';

    transactionsService
      .findById(id)
      .then(setTransaction)
      .catch(() => {
        setError('Não foi possível consultar a transação.');
      });
  }, []);

  return (
    <main style={{ padding: 32 }}>
      <h1>BAMAQ — Processamento de Transações</h1>

      {error && <p>{error}</p>}

      {!transaction && !error && <p>Carregando...</p>}

      {transaction && (
        <div>
          <p>ID: {transaction.id}</p>
          <p>Cliente: {transaction.customer_id}</p>
          <p>Valor: R$ {transaction.value}</p>
          <p>Status: {transaction.status}</p>
        </div>
      )}
    </main>
  );
}
