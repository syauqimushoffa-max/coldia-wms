import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Daftar Adjustment - Coldia WMS',
};

export default function AdjustmentApprovalLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
