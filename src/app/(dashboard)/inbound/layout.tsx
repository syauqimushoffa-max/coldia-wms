import type { Metadata } from "next";
import QuickLocate from "@/components/QuickLocate";

export const metadata: Metadata = {
  title: "Barang Masuk - Coldia WMS",
};

export default function InboundLayout({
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
