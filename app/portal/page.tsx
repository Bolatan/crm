import { Suspense } from 'react';
import { PortalClient } from './portal-client';

export const metadata = {
  title: 'Buyer Portal | OIK Investments',
  description: 'Secure access to your OIK Investments property, invoice and account records.',
};

export default function BuyerPortalPage() {
  return <Suspense fallback={<main className="min-h-screen bg-slate-50" />}><PortalClient /></Suspense>;
}
