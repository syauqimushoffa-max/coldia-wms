'use client';

import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';

interface ThemeToggleProps {
  collapsed?: boolean;
}

export default function ThemeToggle({ collapsed = false }: ThemeToggleProps) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const isDark = theme === 'dark';

  return (
    <div
      className="flex items-center gap-2 py-1.5 px-2 rounded text-xs font-medium w-full"
      style={{
        color: 'var(--text2)',
      }}
    >
      {isDark ? <Moon size={14} /> : <Moon size={14} />}
      {!collapsed && <span className="flex-1">{isDark ? 'Night Theme' : 'Night Theme'}</span>}
      <button
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
        className="relative shrink-0 w-9 h-5 rounded-full transition-colors"
        style={{
          background: isDark ? 'var(--oren)' : 'var(--accent6)',
          border: '1px solid var(--border)',
        }}
        title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      >
        <span
          className="absolute top-0.5 w-3.5 h-3.5 rounded-full transition-transform"
          style={{
            left: '2px',
            background: 'var(--panel)',
            transform: isDark ? 'translateX(16px)' : 'translateX(0)',
          }}
        />
      </button>
    </div>
  );
}
