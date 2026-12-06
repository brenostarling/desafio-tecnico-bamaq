import { useState, type FormEvent } from 'react';

interface TransactionLookupProps {
  onLookup: (id: string) => void;
}

export function TransactionLookup({ onLookup }: TransactionLookupProps) {
  const [id, setId] = useState('');
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const normalizedId = id.trim();

    if (!normalizedId) {
      setError('Informe o identificador da transação.');
      return;
    }

    setError(null);
    onLookup(normalizedId);
  }

  return (
    <section>
      <h2>Consultar transação</h2>

      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="transactionId">Identificador da transação</label>

          <input
            id="transactionId"
            type="text"
            value={id}
            onChange={(event) => setId(event.target.value)}
            placeholder="Informe o UUID da transação"
            required
          />
        </div>

        {error && <p role="alert">{error}</p>}

        <button type="submit">Consultar transação</button>
      </form>
    </section>
  );
}
