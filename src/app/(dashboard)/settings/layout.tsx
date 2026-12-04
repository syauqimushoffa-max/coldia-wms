import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pengaturan Akun - Coldia WMS",
};

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
