import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'OIK Investments | Real Estate CRM',
  description: 'Internal real estate CRM for managing prospects, sales opportunities and agent performance at OIK Investments.',
  openGraph: {
    title: 'OIK Investments | Real Estate CRM',
    description: 'Internal real estate CRM for managing prospects, sales opportunities and agent performance at OIK Investments.',
    images: [
      {
        url: '/nigerian-real-estate-social.png',
        width: 1200,
        height: 630,
        alt: 'OIK Investments — Nigerian real estate CRM',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OIK Investments | Real Estate CRM',
    description: 'Internal real estate CRM for managing prospects, sales opportunities and agent performance at OIK Investments.',
    images: ['/nigerian-real-estate-social.png'],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="bg-background">
      <body className={inter.className}>{children}</body>
    </html>
  );
}
