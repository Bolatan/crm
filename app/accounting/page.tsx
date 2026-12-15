import type { Metadata } from 'next';
import { AccountingModule } from '@/components/accounting/accounting-module';

export const metadata: Metadata = {
  title: 'Accounting | OIK Investments',
  description: 'Manage invoices, manual receipts, bank reconciliation, and the general ledger.',
};

export default function AccountingPage() {
  return <AccountingModule />;
}
