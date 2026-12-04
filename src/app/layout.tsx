import '@/app/globals.css';
import type { Metadata, Viewport } from 'next';
import Providers from '@/app/providers';
import { ACCENT_INIT_SCRIPT } from '@/lib/accentThemes';
import { BG_INIT_SCRIPT } from '@/lib/background';
import { GLASS_INIT_SCRIPT } from '@/lib/glassTheme';
import { FONT_COLOR_INIT_SCRIPT } from '@/lib/fontColor';

export const metadata: Metadata = {
  title: 'Coldia WMS',
  description: 'Coldia Warehouse Management System — Cold Storage',
  manifest: '/manifest.json',
  icons: {
    icon: [{ url: '/icon-192.svg', type: 'image/svg+xml' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Coldia WMS',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#03080f',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className="dark" data-accent="gold" suppressHydrationWarning>
      <body className="poster-root">
        {/* Set preferensi sebelum paint, cegah kedipan warna/latar. */}
        <script dangerouslySetInnerHTML={{ __html: ACCENT_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: BG_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: GLASS_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: FONT_COLOR_INIT_SCRIPT }} />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
