'use client';

import { useEffect, useState } from 'react';
import { Download, Check } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

export default function PwaInstallButton({ visible = true }: { visible?: boolean }) {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (isStandalone()) setInstalled(true);

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((error) => {
        console.error('PWA service worker registration failed:', error);
      });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  async function handleInstall() {
    if (!installPrompt || installed) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setInstallPrompt(null);
  }

  return (
    <button
      type="button"
      onClick={handleInstall}
      hidden={!visible}
      disabled={installed || !installPrompt}
      className="flex items-center gap-2 w-full py-1.5 px-2 rounded text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-60"
      style={{ color: installed ? 'var(--AA5)' : 'var(--accent6)' }}
      title={installed ? 'Aplikasi sudah terinstal' : 'Instal aplikasi ke komputer'}
    >
      {installed ? (
        <Check size={15} strokeWidth={1.8} aria-hidden="true" style={{ color: 'var(--AA2)' }} />
      ) : (
        <Download
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          style={{ color: 'var(--accent6)' }}
        />
      )}
      {installed ? 'Installed' : 'Instal'}
    </button>
  );
}
