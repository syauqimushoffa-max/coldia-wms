import type { Metadata } from "next";
import QuickLocate from "@/components/QuickLocate";

export const metadata: Metadata = {
  title: "Riwayat Putaway - Coldia WMS",
};

export default function RiwayatPutawayLayout({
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
