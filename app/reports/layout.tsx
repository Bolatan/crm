import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Marketing performance | OIK Investments',
  description: 'Explore lead quality, campaign attribution, sales revenue, and manual ad spend for OIK Investments.',
};

export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
