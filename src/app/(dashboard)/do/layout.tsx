import type { Metadata } from "next";
import QuickLocate from "@/components/QuickLocate";

export const metadata: Metadata = {
  title: "Surat Pengambilan - Coldia WMS",
};

export default function DOLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <QuickLocate />
    </>
  );
}
