import type { Metadata } from "next";
import QuickLocate from "@/components/QuickLocate";

export const metadata: Metadata = {
  title: "Outbound Report - Coldia WMS",
};

export default function OpnameLayout({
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
