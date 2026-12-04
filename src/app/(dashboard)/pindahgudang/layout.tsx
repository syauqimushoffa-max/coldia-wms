import type { Metadata } from 'next';
import QuickLocate from '@/components/QuickLocate';

export const metadata: Metadata = {
  title: 'Pindah Gudang - Coldia WMS',
};

export default function PindahGudangLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <QuickLocate />
    </>
  );
}
