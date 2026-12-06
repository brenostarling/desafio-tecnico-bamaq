import { useState, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface TransactionLookupProps {
  onLookup: (id: string) => void;
  transactionId?: string;
}

export function TransactionLookup({ onLookup, transactionId }: TransactionLookupProps) {
  const [id, setId] = useState(transactionId ?? '');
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
    <Card>
      <CardHeader>
        <CardTitle>Consultar transação</CardTitle>
        <CardDescription>Busque uma transação existente pelo identificador.</CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="transactionId">Identificador da transação</Label>

            <Input
              id="transactionId"
              type="text"
              value={id}
              onChange={(event) => setId(event.target.value)}
              placeholder="Informe o UUID da transação"
              required
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" variant="secondary" className="w-full" size="lg">
            Consultar transação
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
