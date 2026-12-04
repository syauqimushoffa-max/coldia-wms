import type { Metadata } from "next";
import QuickLocate from "@/components/QuickLocate";

export const metadata: Metadata = {
  title: "Riwayat Adjustment - Coldia WMS",
};

export default function RiwayatAdjustmentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <QuickLocate />
    </>
  );
}
