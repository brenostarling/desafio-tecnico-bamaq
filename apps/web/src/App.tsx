import { useState } from 'react';

import { CreateTransactionForm } from './components/CreateTransactionForm';
import type { CreateTransactionResponse } from './types/transaction';

function App() {
  const [createdTransaction, setCreatedTransaction] = useState<CreateTransactionResponse | null>(
    null,
  );

  return (
    <main>
      <header>
        <h1>BAMAQ - Breno Starling</h1>
      </header>

      <CreateTransactionForm onCreated={setCreatedTransaction} />

      {createdTransaction && (
        <section aria-live="polite">
          <h2>Transação criada com sucesso</h2>

          <p>
            <strong>ID:</strong> {createdTransaction.id}
          </p>

          <p>
            <strong>Status inicial:</strong> {createdTransaction.status}
          </p>
        </section>
      )}
    </main>
  );
}

export default App;
