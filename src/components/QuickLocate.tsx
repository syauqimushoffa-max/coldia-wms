// components/QuickLocate.tsx
'use client';

import { useState, useEffect } from 'react';
import { MapPin, X } from 'lucide-react';

// Inner component yang pakai useChamber — di-lazy load
// Dibuat di bawah sebagai named export terpisah
import QuickLocateInner from './QuickLocateInner';
export default function QuickLocate() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <>
      {/* FAB */}
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="Quick locate produk"
        title="Quick locate produk (Ctrl+K)"
        className={`
          no-print fixed bottom-6 right-6 z-50 w-9 h-9 rounded-full flex items-center justify-center
          shadow-lg transition-all duration-150 bg-[var(--accent)] text-[color:var(--on-accent)] hover:scale-105
          ${open ? 'ring-2 ring-[var(--accent)] scale-105' : ''}
        `}
      >
        <MapPin size={20} strokeWidth={1.8} aria-hidden="true" />
      </button>

      {/* Backdrop */}
      {open && <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />}

      {/* Popup — hanya render QuickLocateInner kalau open */}
      {open && (
        <div className="fixed bottom-20 right-6 z-50 w-[380px] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[520px]">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100 dark:border-gray-800">
            <MapPin size={16} strokeWidth={1.8} aria-hidden="true" />
            <span className="text-sm font-medium flex-1">Quick locate produk</span>
            <button
              onClick={() => setOpen(false)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 ml-1"
            >
              <X size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>

          {/* Inner: pakai context, hanya diload saat popup dibuka */}
          <QuickLocateInner onClose={() => setOpen(false)} />
        </div>
      )}
    </>
  );
}
