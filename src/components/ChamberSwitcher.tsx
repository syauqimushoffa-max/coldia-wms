'use client';
import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useChamber } from '@/context/ChamberContext';

interface Props {
  compact?: boolean;
}

export function ChamberSwitcher({ compact = false }: Props) {
  const {
    locations,
    chambers,
    activeLocation,
    activeChamber,
    setActiveLocation,
    setActiveChamber,
    loading,
  } = useChamber();

  const [open, setOpen] = useState(false);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const dropdownHeight = 320; // max-h-72 (~288px) + header
    const openUpward = spaceBelow < dropdownHeight && rect.top > dropdownHeight;

    setDropdownStyle({
      position: 'fixed',
      zIndex: 9999,
      minWidth: Math.max(rect.width, 240),
      left: compact ? undefined : rect.left,
      right: compact ? window.innerWidth - rect.right : undefined,
      ...(openUpward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    });
  }, [open, compact]);

  if (loading)
    return (
      <div
        className="text-[11px] font-sans px-2 py-1 rounded"
        style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
      >
        ...
      </div>
    );

  const dropdown = open && (
    <>
      <div className="fixed inset-0 z-[9998]" onClick={() => setOpen(false)} />
      <div
        className="rounded-lg overflow-hidden shadow-xl"
        style={{
          ...dropdownStyle,
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-3 py-2 text-[11px] font-bold uppercase tracking-widest"
          style={{
            background: 'var(--header)',
            color: 'var(--text2)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          Pilih Lokasi & Chamber
        </div>

        <div className="p-2 max-h-72 overflow-y-auto">
          {locations.map((loc) => {
            const locChambers = chambers.filter((c) => c.location_id === loc.id && c.is_active !== false);
            if (locChambers.length === 0) return null;
            const isActiveLoc = loc.id === activeLocation?.id;
            return (
              <div key={loc.id} className="mb-3">
                <div
                  className="px-2 py-1 text-[11px] font-bold uppercase tracking-widest"
                  style={{
                    color: isActiveLoc ? 'var(--accent)' : 'var(--dim)',
                  }}
                >
                  📍 {loc.name}
                </div>
                <div className="grid grid-cols-4 gap-1 px-1">
                  {locChambers.map((ch) => {
                    const isActive = ch.id === activeChamber?.id;
                    return (
                      <button
                        key={ch.id}
                        onClick={() => {
                          setActiveLocation(loc);
                          setActiveChamber(ch);
                          setOpen(false);
                        }}
                        className="py-1.5 rounded text-xs font-bold font-mono transition-all"
                        style={{
                          background: isActive ? 'var(--panel2)' : 'rgba(255,255,255,.03)',
                          border: `1px solid ${isActive ? 'var(--br)' : 'var(--accent6)'}`,
                          color: isActive ? 'var(--accent2)' : 'var(--dim)',
                        }}
                      >
                        {ch.code}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );

  return (
    <div className="relative w-full">
      <button
        ref={triggerRef}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 rounded-md font-sans font-semibold transition-all w-full"
        style={{
          background: 'var(--cform)',
          border: '1px solid var(--accent6)',
          color: 'var(--text)',
          padding: compact ? '4px 8px' : '6px 10px',
          fontSize: compact ? '10px' : '11px',
        }}
      >
        <span>📍</span>
        <span className="font-mono truncate flex-1 text-left">
          {activeLocation ? activeLocation.name : '—'}
        </span>
        <span className="font-black" style={{ color: 'var(--text)' }}>
          {activeChamber ? activeChamber.code : '—'}
        </span>
        <span style={{ color: 'var(--dim)', fontSize: '9px' }}>▾</span>
      </button>

      {typeof window !== 'undefined' && createPortal(dropdown, document.body)}
    </div>
  );
}
