import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Blank SO - Coldia WMS",
};

export default function StockOpnameLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
