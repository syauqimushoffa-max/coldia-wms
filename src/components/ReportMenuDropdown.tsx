'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Check,
  List,
  LayoutGrid,
  PieChart,
  Printer,
  FileSpreadsheet,
  Layers2,
} from 'lucide-react';

type TabValue = 'detail' | 'summary';

type Props = {
  tab?: TabValue;
  onChangeTab?: (t: TabValue) => void;
  showStats?: boolean;
  onToggleStats?: (v: boolean) => void;
  onExportExcel?: () => void;
  onPrint?: () => void;
  canExport?: boolean;
  exportLabel?: string;
  printLabel?: string;
};

export default function ReportMenuDropdown({
  tab,
  onChangeTab,
  showStats,
  onToggleStats,
  onExportExcel,
  onPrint,
  canExport = true,
  exportLabel = 'Export Excel',
  printLabel = 'Cetak',
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const PANEL_WIDTH = 256; // w-64

  // Posisi fixed + koordinat dari getBoundingClientRect: panel tidak
  // terpotong oleh ancestor overflow-hidden (mis. panel filter yang rounded).
  const openMenu = () => {
    const btn = btnRef.current;
    if (btn) {
      const r = btn.getBoundingClientRect();
      setPos({ top: r.bottom + 8, left: Math.max(8, r.right - PANEL_WIDTH) });
    }
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open || !panelRef.current || !btnRef.current) return;
    const panelHeight = panelRef.current.offsetHeight;
    const r = btnRef.current.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - PANEL_WIDTH - 8);
    let top = r.bottom + 8;
    if (top + panelHeight > window.innerHeight - 8) {
      top = Math.max(8, r.top - panelHeight - 8);
    }
    setPos({ top, left: Math.min(Math.max(8, r.right - PANEL_WIDTH), maxLeft) });
  }, [open]);

  // Tutup saat scroll/resize: posisi fixed akan terlepas dari tombolnya.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node) && !panelRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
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
    Icon: typeof List | typeof PieChart,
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

  const action = (
    onClick: () => void,
    label: string,
    Icon: typeof Printer,
    disabled = false,
  ): ReactNode => (
    <button
      role="menuitem"
      onClick={() => {
        setOpen(false);
        onClick();
      }}
      disabled={disabled}
      className="flex w-full items-center gap-2 px-3 py-2 rounded-md text-left text-[13px] font-sans transition-colors disabled:opacity-40"
      style={{ color: disabled ? 'var(--dim)' : 'var(--text)' }}
    >
      <Icon size={15} className="shrink-0" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
    </button>
  );

  const divider = <div className="my-1 h-px bg-[var(--border)]" />;
  const sectionTitle = (text: string) => (
    <div
      className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest"
      style={{ color: 'var(--dim)' }}
    >
      {text}
    </div>
  );

  const hasCetak = !!onExportExcel || !!onPrint;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={btnRef}
        onClick={() => (open ? setOpen(false) : openMenu())}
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

      {open && pos && (
        <div
          ref={panelRef}
          role="menu"
          className="fixed w-64 rounded-xl overflow-hidden z-50"
          style={{
            top: pos.top,
            left: pos.left,
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.5)',
          }}
        >
          {onChangeTab && (
            <>
              <div className="px-2 pt-2">
                {sectionTitle('Tampilan')}
                <div className="flex flex-col gap-0.5">
                  {option(tab === 'detail', () => onChangeTab('detail'), 'Detail Transaksi', List)}
                  {option(
                    tab === 'summary',
                    () => onChangeTab('summary'),
                    'Ringkasan Per Produk',
                    LayoutGrid,
                  )}
                </div>
              </div>
              {divider}
            </>
          )}

          {onToggleStats && (
            <div className="px-2 pt-2">
              {sectionTitle('Statistik')}
              <div className="flex flex-col gap-0.5">
                {option(showStats ?? false, () => onToggleStats(true), 'Tampilkan Statistik', PieChart)}
                {option(
                  !(showStats ?? false),
                  () => onToggleStats(false),
                  'Sembunyikan Statistik',
                  PieChart,
                )}
              </div>
            </div>
          )}

          {hasCetak && (
            <>
              {divider}
              <div className="px-2 pt-2 pb-2">
                {sectionTitle('Cetak')}
                <div className="flex flex-col gap-0.5">
                  {onExportExcel && action(onExportExcel, exportLabel, FileSpreadsheet, !canExport)}
                  {onPrint && action(onPrint, printLabel, Printer, !canExport)}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
