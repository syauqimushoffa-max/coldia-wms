import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Adjustment Approval - Coldia WMS',
};

export default function AdjustmentApprovalLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
