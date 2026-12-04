'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Check,
  List,
  LayoutGrid,
  Package,
  CalendarDays,
  PieChart,
  Printer,
  FileSpreadsheet,
  Layers2,
} from 'lucide-react';

type Props = {
  activeTab: 'current' | 'historical';
  onChangeTab: (t: 'current' | 'historical') => void;
  view: 'label' | 'product';
  onChangeView: (v: 'label' | 'product') => void;
  analisa: 'hidden' | 'shown';
  onChangeAnalisa: (v: 'hidden' | 'shown') => void;
  canPrint: boolean;
  onPrintPdf: () => void;
  onPrintExcel: () => void;
};

export default function InventoryMenuDropdown({
  activeTab,
  onChangeTab,
  view,
  onChangeView,
  analisa,
  onChangeAnalisa,
  canPrint,
  onPrintPdf,
  onPrintExcel,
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

  const option = (
    active: boolean,
    onClick: () => void,
    label: string,
    Icon: typeof Package | typeof CalendarDays | typeof List | typeof LayoutGrid | typeof PieChart,
  ) => (
    <button
      role="menuitemradio"
      aria-checked={active}
      onClick={onClick}
      className="flex w-full items-center gap-2 px-3 py-2 rounded-md text-left text-[13px] font-sans transition-colors"
      style={{
        background: active ? 'rgb(var(--accent-rgb) / .14)' : 'transparent',
        color: active ? 'var(--accent)' : 'var(--text)',
      }}
    >
      <Icon size={15} className="shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
      {active && <Check size={14} className="shrink-0" aria-hidden />}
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
          className="absolute right-0 top-full mt-2 w-64 rounded-xl overflow-hidden z-50"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)',
          }}
        >
          {/* ▮ Mode */}
          <div className="px-2 pt-2">
            <div
              className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: 'var(--dim)' }}
            >
              Mode
            </div>
            <div className="flex flex-col gap-0.5">
              {option(activeTab === 'current', () => onChangeTab('current'), 'Stok Sekarang', Package)}
              {option(activeTab === 'historical', () => onChangeTab('historical'), 'Stok Per Tanggal', CalendarDays)}
            </div>
          </div>
          {divider}

          {/* ▮ Tampilan */}
          <div className="px-2 pt-2">
            <div
              className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: 'var(--dim)' }}
            >
              Tampilan
            </div>
            <div className="flex flex-col gap-0.5">
              {option(view === 'label', () => onChangeView('label'), 'Per Label', List)}
              {option(view === 'product', () => onChangeView('product'), 'Per Produk', LayoutGrid)}
            </div>
          </div>
          {divider}

          {/* ▮ Analisa */}
          <div className="px-2 pt-2">
            <div
              className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: 'var(--dim)' }}
            >
              Analisa
            </div>
            <div className="flex flex-col gap-0.5">
              {option(analisa === 'shown', () => onChangeAnalisa('shown'), 'Tampilkan Analisa', PieChart)}
              {option(analisa === 'hidden', () => onChangeAnalisa('hidden'), 'Sembunyikan Analisa', PieChart)}
            </div>
          </div>
          {divider}

          {/* ▮ Cetak */}
          <div className="px-2 pt-2 pb-2">
            <div
              className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
              style={{ color: 'var(--dim)' }}
            >
              Cetak
            </div>
            <div className="flex flex-col gap-0.5">
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPrintPdf();
                }}
                disabled={!canPrint}
                className="flex w-full items-center gap-2 px-3 py-2 rounded-md text-left text-[13px] font-sans transition-colors disabled:opacity-40"
                style={{ color: canPrint ? 'var(--text)' : 'var(--dim)' }}
              >
                <Printer size={15} className="shrink-0" aria-hidden />
                <span className="flex-1 truncate">Cetak PDF</span>
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPrintExcel();
                }}
                disabled={!canPrint}
                className="flex w-full items-center gap-2 px-3 py-2 rounded-md text-left text-[13px] font-sans transition-colors disabled:opacity-40"
                style={{ color: canPrint ? 'var(--text)' : 'var(--dim)' }}
              >
                <FileSpreadsheet size={15} className="shrink-0" aria-hidden />
                <span className="flex-1 truncate">Export Excel</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
