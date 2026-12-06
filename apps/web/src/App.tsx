import { useEffect, useState } from 'react';
import axios from 'axios';
import { LoaderCircle } from 'lucide-react';

import { CreateTransactionForm } from './components/CreateTransactionForm';
import { TransactionLookup } from './components/TransactionLookup';
import { TransactionStatusBadge } from './components/TransactionStatusBadge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
    <main className="min-h-svh bg-[radial-gradient(ellipse_at_top,_oklch(0.96_0.02_250),_oklch(0.98_0.005_240)_45%,_oklch(0.97_0.01_200))]">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-10 sm:px-6 lg:px-8">
        <header className="space-y-2">
          <p className="text-sm font-medium tracking-wide text-sky-800/70 uppercase">
            Desafio técnico
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            BAMAQ — Breno Starling
          </h1>
        </header>

        <div className="grid gap-6 md:grid-cols-2">
          <CreateTransactionForm onCreated={handleCreated} />

          <TransactionLookup
            key={selectedTransaction?.id ?? 'empty'}
            onLookup={handleLookup}
            transactionId={selectedTransaction?.id}
          />
        </div>

        {selectedTransaction && (
          <Card aria-live="polite">
            <CardHeader className="border-b">
              <CardTitle>Detalhes da transação</CardTitle>
              <CardDescription>Acompanhe o status e os dados da consulta.</CardDescription>
            </CardHeader>

            <CardContent className="space-y-4 pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    ID
                  </p>
                  <p className="font-mono text-sm break-all text-foreground">
                    {selectedTransaction.id}
                  </p>
                </div>

                {currentStatus && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Status
                    </p>
                    <TransactionStatusBadge status={currentStatus} />
                  </div>
                )}
              </div>

              {isLoading && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" />
                  Consultando transação...
                </p>
              )}

              {transaction && (
                <div className="grid gap-3 rounded-lg border bg-muted/40 p-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Cliente
                    </p>
                    <p className="text-sm font-medium text-foreground">{transaction.customer_id}</p>
                  </div>

                  <div className="space-y-1">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Valor
                    </p>
                    <p className="text-sm font-medium text-foreground">
                      {Number(transaction.value).toLocaleString('pt-BR', {
                        style: 'currency',
                        currency: 'BRL',
                      })}
                    </p>
                  </div>
                </div>
              )}

              {isProcessing && (
                <p className="flex items-center gap-2 text-sm text-sky-800">
                  <LoaderCircle className="size-4 animate-spin" />
                  Processando transação...
                </p>
              )}

              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                >
                  {error}
                </p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}

export default App;
