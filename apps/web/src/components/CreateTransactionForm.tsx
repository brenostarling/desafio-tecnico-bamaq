import { useState, type FormEvent } from 'react';
import axios from 'axios';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { transactionsService } from '../services/transactions.service';
import type { CreateTransactionResponse } from '../types/transaction';

interface CreateTransactionFormProps {
  onCreated: (transaction: CreateTransactionResponse) => void;
}

export function CreateTransactionForm({ onCreated }: CreateTransactionFormProps) {
  const [customerId, setCustomerId] = useState('');
  const [value, setValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const normalizedCustomerId = customerId.trim();
    const amount = Number(value);

    if (!normalizedCustomerId) {
      setError('Informe o identificador do cliente.');
      return;
    }

    if (!value.trim() || !Number.isFinite(amount) || amount <= 0) {
      setError('Informe um valor válido maior que zero.');
      return;
    }

    setIsSubmitting(true);

    try {
      const transaction = await transactionsService.create({
        customer_id: normalizedCustomerId,
        value: amount,
      });

      onCreated(transaction);

      setCustomerId('');
      setValue('');
    } catch (error) {
      if (axios.isAxiosError(error)) {
        setError(
          error.response
            ? 'Não foi possível criar a transação. Verifique os dados enviados.'
            : 'Não foi possível conectar à API.',
        );
      } else {
        setError('Ocorreu um erro inesperado.');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nova transação</CardTitle>
        <CardDescription>Crie uma transação informando cliente e valor.</CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="customerId">Identificador do cliente</Label>

            <Input
              id="customerId"
              type="text"
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              placeholder="Ex.: customer-123"
              disabled={isSubmitting}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="value">Valor da transação</Label>

            <Input
              id="value"
              type="number"
              min="0.01"
              step="0.01"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="1500.00"
              disabled={isSubmitting}
              required
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <Button type="submit" disabled={isSubmitting} className="w-full" size="lg">
            {isSubmitting ? 'Enviando...' : 'Criar transação'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
