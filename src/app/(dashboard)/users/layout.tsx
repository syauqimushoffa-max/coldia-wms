import type { Metadata } from 'next';
import QuickLocate from '@/components/QuickLocate';

export const metadata: Metadata = {
  title: 'Master User - Coldia WMS',
};

export default function ProductsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <QuickLocate />
    </>
  );
}
