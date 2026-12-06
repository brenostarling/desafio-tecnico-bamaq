import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { TransactionStatus } from '../types/transaction';

const STATUS_STYLES: Record<TransactionStatus, string> = {
  PENDING: 'border-transparent bg-amber-100 text-amber-800',
  PROCESSING: 'border-transparent bg-sky-100 text-sky-800',
  APPROVED: 'border-transparent bg-emerald-100 text-emerald-800',
  REJECTED: 'border-transparent bg-rose-100 text-rose-800',
  FAILED: 'border-transparent bg-rose-100 text-rose-800',
};

interface TransactionStatusBadgeProps {
  status: TransactionStatus;
}

export function TransactionStatusBadge({ status }: TransactionStatusBadgeProps) {
  return (
    <Badge variant="outline" className={cn(STATUS_STYLES[status])}>
      {status}
    </Badge>
  );
}
