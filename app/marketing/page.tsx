import type { Metadata } from 'next';
import { MarketingModule } from '@/components/marketing/marketing-module';

export const metadata: Metadata = {
  title: 'Marketing | OIK Investments',
  description: 'Connect campaign spend to lead quality, won deals, and attributed revenue.',
};

export default function MarketingPage() {
  return <MarketingModule />;
}
