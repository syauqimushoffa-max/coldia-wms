'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  AlertTriangle,
  Layers2,
  Package,
  Square,
  Layers,
  RotateCcw,
  Map,
  Image,
} from 'lucide-react';
import { MAP_COLOR_GROUPS, MAP_COLOR_LABELS, type MapColors } from '@/lib/mapColors';

type Props = {
  totalSlots: number;
  occupiedCount: number;
  emptyCount: number;
  overCapacityCount: number;
  rackCount: number;
  mapColors: MapColors;
  onMapColorChange: (key: keyof MapColors, value: string) => void;
  onResetMapColors: () => void;
  onPrintOccupied: () => void;
  onPrintEmpty: () => void;
  onPrintAll: () => void;
  onPrintOverCapacity: () => void;
  onPrintMapKosong?: () => void;
  onPrintMapTerisi?: () => void;
  onPrintMapImageKosong?: () => void;
  onPrintMapImageTerisi?: () => void;
};

const itemClass =
  'flex w-full items-center gap-2 px-3 py-2 rounded-md text-left text-[13px] font-sans transition-colors hover:bg-white/5';

export default function MapMenuDropdown({
  totalSlots,
  occupiedCount,
  emptyCount,
  overCapacityCount,
  rackCount,
  mapColors,
  onMapColorChange,
  onResetMapColors,
  onPrintOccupied,
  onPrintEmpty,
  onPrintAll,
  onPrintOverCapacity,
  onPrintMapKosong,
  onPrintMapTerisi,
  onPrintMapImageKosong,
  onPrintMapImageTerisi,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const printItem = (
    onClick: () => void,
    label: string,
    Icon: typeof Package,
    count?: number,
    iconColor?: string,
  ) => (
    <button
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      className={itemClass}
      style={{ color: 'var(--text)' }}
    >
      <Icon
        size={15}
        className="shrink-0"
        style={iconColor ? { color: iconColor } : undefined}
        aria-hidden
      />
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span className="font-sans text-[11px] tabular-nums" style={{ color: 'var(--dim)' }}>
          {count}
        </span>
      )}
    </button>
  );

  const divider = <div className="my-1 h-px bg-[var(--border)]" />;

  return (
    <div ref={rootRef} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold transition-all"
        style={{
          background: open ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
          border: '1px solid var(--border)',
          color: open ? 'var(--accent)' : 'var(--dim)',
        }}
      >
        <Layers2 size={14} aria-hidden />
        Menu
        <ChevronDown
          size={13}
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-2 w-72 rounded-xl overflow-hidden z-50 max-h-[70vh] overflow-y-auto"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)',
          }}
        >
          {/* ▮ Cetak */}
          <div className="px-2 pt-2">
            <div
              className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: 'var(--dim)' }}
            >
              Cetak
            </div>
            <div className="flex flex-col gap-0.5">
              {printItem(onPrintOccupied, 'Cetak Slot Terisi', Package, occupiedCount)}
              {printItem(onPrintEmpty, 'Cetak Slot Kosong', Square, emptyCount)}
              {printItem(onPrintAll, 'Cetak Semua Slot', Layers, totalSlots)}
              {printItem(
                onPrintOverCapacity,
                'Over Capacity',
                AlertTriangle,
                overCapacityCount,
                overCapacityCount > 0 ? '#f87171' : undefined,
              )}
              {onPrintMapKosong && printItem(onPrintMapKosong, 'Print a blank map', Map)}
              {onPrintMapTerisi && printItem(onPrintMapTerisi, 'Print a filled map', Map)}
              {onPrintMapImageKosong &&
                printItem(onPrintMapImageKosong, 'Print a blank map image', Image)}
              {onPrintMapImageTerisi &&
                printItem(onPrintMapImageTerisi, 'Print a filled map image', Image)}
            </div>
          </div>
          {divider}

          {/* ▮ Warna Peta */}
          <div className="px-2 pt-2 pb-2">
            <div className="px-2 pb-1 flex items-center justify-between gap-2">
              <span
                className="text-[10px] font-bold uppercase tracking-widest"
                style={{ color: 'var(--dim)' }}
              >
                Warna Peta
              </span>
              <button
                onClick={onResetMapColors}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-[9px] uppercase tracking-wider font-bold transition-colors hover:bg-white/5"
                style={{ color: 'var(--dim)' }}
                title="Kembalikan semua warna ke setelan awal"
              >
                <RotateCcw size={11} aria-hidden />
                Reset
              </button>
            </div>
            {MAP_COLOR_GROUPS.map((group) => (
              <div key={group.title} className="px-1 pt-1.5">
                <div
                  className="text-[9px] font-sans uppercase tracking-widest pb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  {group.title}
                </div>
                <div className="grid grid-cols-2 gap-0.5">
                  {group.keys.map((key) => (
                    <label
                      key={key}
                      className="flex items-center gap-1.5 px-1.5 py-1 rounded cursor-pointer transition-colors hover:bg-white/5"
                      title={MAP_COLOR_LABELS[key]}
                    >
                      <input
                        type="color"
                        value={mapColors[key]}
                        onChange={(e) => onMapColorChange(key, e.target.value)}
                        className="w-5 h-5 shrink-0 rounded-sm border-0 p-0 cursor-pointer bg-transparent"
                        aria-label={MAP_COLOR_LABELS[key]}
                      />
                      <span className="text-[9px] leading-tight" style={{ color: 'var(--text)' }}>
                        {MAP_COLOR_LABELS[key]}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
