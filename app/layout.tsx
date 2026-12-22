import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'OIK Investments | CRM & Operations',
  description: 'OIK Investments CRM and operations workspace for property sales, finance, contracts and customer accounts.',
  icons: {
    icon: '/favicon.ico',
    apple: '/oik-emblem.png',
  },
  openGraph: {
    title: 'OIK Investments | CRM & Operations',
    description: 'OIK Investments CRM and operations workspace for property sales, finance, contracts and customer accounts.',
    images: [{
      url: '/nigerian-real-estate-social.png',
      width: 1200,
      height: 630,
      alt: 'OIK Investments — Nigerian real estate CRM and operations',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OIK Investments | CRM & Operations',
    description: 'OIK Investments CRM and operations workspace for property sales, finance, contracts and customer accounts.',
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
