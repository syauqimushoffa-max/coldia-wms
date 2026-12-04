'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import {
  ACCENT_THEMES,
  ACCENT_CHANGE_EVENT,
  DEFAULT_ACCENT,
  applyAccent,
  getStoredAccent,
} from '@/lib/accentThemes';

interface AccentPickerProps {
  // popover: baris ringkas untuk menu profil/login. settings: kartu penuh dengan nama.
  variant?: 'popover' | 'settings';
  collapsed?: boolean;
}

type AccentTheme = (typeof ACCENT_THEMES)[number];

function useCurrentAccent() {
  const [current, setCurrent] = useState<string>(DEFAULT_ACCENT);

  useEffect(() => {
    setCurrent(document.documentElement.getAttribute('data-accent') || getStoredAccent());
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      setCurrent(detail || document.documentElement.getAttribute('data-accent') || DEFAULT_ACCENT);
    };
    window.addEventListener(ACCENT_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(ACCENT_CHANGE_EVENT, onChange);
  }, []);

  return current;
}

const swatchBox = (t: AccentTheme, selected: boolean, size: number): CSSProperties => ({
  width: size,
  height: size,
  borderRadius: '9999px',
  background: t.swatch,
  boxShadow: selected
    ? '0 0 0 2px var(--panel), 0 0 0 4px var(--accent)'
    : 'inset 0 0 0 1px rgba(0,0,0,0.25)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
});

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--dim)]';

export default function AccentPicker({
  variant = 'popover',
  collapsed = false,
}: AccentPickerProps) {
  const current = useCurrentAccent();
  const active = ACCENT_THEMES.find((t) => t.id === current) ?? ACCENT_THEMES[0];

  if (variant === 'settings') {
    return (
      <div
        className="rounded-lg p-6 border"
        style={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
          <h2 className="text-lg font-bold">Warna Aksen</h2>
        </div>

        <div
          role="radiogroup"
          aria-label="Pilih warna aksen"
          className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2"
        >
          {ACCENT_THEMES.map((t) => {
            const selected = t.id === current;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => applyAccent(t.id)}
                className={`rounded-md px-2 py-3 flex flex-col items-center gap-2 border transition-all ${focusRing}`}
                style={{
                  background: selected ? 'rgb(var(--accent-rgb) / .1)' : 'transparent',
                  borderColor: selected ? 'var(--accent)' : 'var(--border)',
                  cursor: 'pointer',
                }}
              >
                <span style={swatchBox(t, selected, 30)} aria-hidden>
                  {selected && <Check size={18} strokeWidth={3.5} color="#1a1207" />}
                </span>
                <span
                  className="text-[10px] font-sans font-semibold leading-tight text-center"
                  style={{ color: selected ? 'var(--accent)' : 'var(--dim)' }}
                >
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-[11px] mt-3 font-sans" style={{ color: 'var(--dim)' }}>
          {active.description}
        </p>
      </div>
    );
  }

  const size = collapsed ? 16 : 18;
  return (
    <div
      className="flex flex-col gap-1.5 py-1.5 px-2 rounded text-xs font-medium w-full"
      style={{ color: 'var(--text2)' }}
    >
      {!collapsed && (
        <span className="truncate" title={active.description}>
          Aksen: {active.label}
        </span>
      )}
      <div role="radiogroup" aria-label="Pilih warna aksen" className="flex flex-wrap gap-1.5">
        {ACCENT_THEMES.map((t) => {
          const selected = t.id === current;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`Tema ${t.label}`}
              title={t.label}
              onClick={() => applyAccent(t.id)}
              className={`rounded-full transition-transform hover:scale-110 ${focusRing}`}
              style={{
                ...swatchBox(t, selected, size),
                boxShadow: selected
                  ? '0 0 0 2px #2c2c31, 0 0 0 4px var(--accent)'
                  : 'inset 0 0 0 1px rgba(0,0,0,0.35)',
                cursor: 'pointer',
              }}
            >
              {selected && (
                <Check size={size * 0.65} strokeWidth={3.5} color="#1a1207" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
