import type { Metadata } from 'next';
import QuickLocate from '@/components/QuickLocate';

export const metadata: Metadata = {
  title: 'Daftar Pindah Gudang - Coldia WMS',
};

export default function ProductsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <QuickLocate />
    </>
  );
}
