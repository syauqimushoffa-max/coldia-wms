'use client';
import { useState, useMemo, ReactNode } from 'react';
import * as XLSX from 'xlsx';
import { ClipboardList } from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Item {
  uid: string;
  produk: string;
  qty: string;
  satuan: string;
  kondisi: string;
  keterangan: string;
}

interface Slot {
  uid: string;
  id: string;
  chamber: string;
  rack: string;
  plong: string;
  sub: number;
  level: string;
  type: 'slot' | 'floor';
  items: Item[];
}

// ─── Data Master ─────────────────────────────────────────────────────────────
const CHAMBERS = ['C1', 'C2', 'C3'];
const RACKS = {
  C1: ['A', 'B', 'C'],
  C2: ['D', 'E', 'F'],
  C3: ['G', 'H', 'I', 'J'],
} as const;
const PLONGS_PER_RACK = 5;
const LEVELS = ['A', 'B', 'C', 'D'];
const SUBS = [1, 2];
const KONDISI_OPTIONS = ['OK', 'Rusak', 'Perlu Cek'];
const SATUAN_OPTIONS = ['Karton', 'Pcs', 'Kg'];

let _uid = 1;
const uid = () => String(_uid++);

function emptyItem(): Item {
  return {
    uid: uid(),
    produk: '',
    qty: '',
    satuan: 'Karton',
    kondisi: 'OK',
    keterangan: '',
  };
}

function generateSlots(racks: string[], chamberOverride: string | null = null): Slot[] {
  const slots: Slot[] = [];
  for (const rack of racks) {
    for (let plong = 1; plong <= PLONGS_PER_RACK; plong++) {
      for (const level of LEVELS) {
        for (const sub of SUBS) {
          const ch =
            chamberOverride ??
            (Object.keys(RACKS).find((c) =>
              RACKS[c as keyof typeof RACKS].includes(rack as never),
            ) ||
              '');
          slots.push({
            uid: uid(),
            id: `${ch}.${rack}.${String(plong).padStart(2, '0')}.${sub}${level}`,
            chamber: ch,
            rack,
            plong: String(plong).padStart(2, '0'),
            sub,
            level,
            type: 'slot',
            items: [emptyItem()],
          });
        }
      }
    }
  }
  return slots;
}
// ← taruh di LUAR fungsi Badge
const colorMap = {
  blue: 'bg-blue-900/60 text-blue-300 border-blue-700/50',
  teal: 'bg-teal-900/60 text-teal-300 border-teal-700/50',
  amber: 'bg-amber-900/60 text-amber-300 border-amber-700/50',
  rose: 'bg-rose-900/60 text-rose-300 border-rose-700/50',
  violet: 'bg-violet-900/60 text-violet-300 border-violet-700/50',
} as const;

function Badge({
  color,
  children,
}: {
  color: keyof typeof colorMap; // ← sekarang bisa resolve dengan benar
  children: ReactNode;
}) {
  return (
    <span
      className={`text-[11px] font-sans font-bold px-1.5 py-0.5 rounded border ${colorMap[color]}`}
    >
      {children}
    </span>
  );
}

// ─── Item Row ─────────────────────────────────────────────────────────────────
function ItemRow({
  item,
  isFirst,
  isOnly,
  slotUid,
  onChangeItem,
  onAddItem,
  onRemoveItem,
}: {
  item: Item;
  isFirst: boolean;
  isOnly: boolean;
  slotUid: string;
  onChangeItem: (slotUid: string, itemUid: string, field: string, value: string) => void;
  onAddItem: (slotUid: string) => void;
  onRemoveItem: (slotUid: string, itemUid: string) => void;
}) {
  return (
    <div
      className={`flex gap-1.5 items-center flex-wrap ${!isFirst ? 'mt-1.5 pt-1.5 border-t border-slate-700/40' : ''}`}
    >
      {!isFirst && (
        <span className="text-[11px] text-slate-600 font-sans w-4 shrink-0 text-center">+</span>
      )}
      {isFirst && <div className="w-4 shrink-0" />}

      {/* Produk */}
      <input
        type="text"
        value={item.produk}
        placeholder="Nama produk..."
        onChange={(e) => onChangeItem(slotUid, item.uid, 'produk', e.target.value)}
        className="flex-1 min-w-[140px] bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1.5 placeholder-slate-600 focus:outline-none focus:border-orange-500/60 transition-colors"
      />
      {/* QTY */}
      <input
        type="text"
        inputMode="numeric"
        value={item.qty}
        placeholder="0"
        min="0"
        onChange={(e) => onChangeItem(slotUid, item.uid, 'qty', e.target.value)}
        className="w-16 bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1.5 placeholder-slate-600 focus:outline-none focus:border-orange-500/60 text-center transition-colors"
      />
      {/* Satuan */}
      <select
        value={item.satuan}
        onChange={(e) => onChangeItem(slotUid, item.uid, 'satuan', e.target.value)}
        className="bg-slate-800 border border-slate-700 text-slate-300 text-xs rounded px-1.5 py-1.5 focus:outline-none focus:border-orange-500/60 transition-colors"
      >
        {SATUAN_OPTIONS.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      {/* Kondisi */}
      <select
        value={item.kondisi}
        onChange={(e) => onChangeItem(slotUid, item.uid, 'kondisi', e.target.value)}
        className={`bg-slate-800 border text-xs rounded px-1.5 py-1.5 focus:outline-none transition-colors ${
          item.kondisi === 'OK'
            ? 'border-teal-700/60 text-teal-400'
            : item.kondisi === 'Rusak'
              ? 'border-rose-700/60 text-rose-400'
              : 'border-amber-700/60 text-amber-400'
        }`}
      >
        {KONDISI_OPTIONS.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      {/* Keterangan */}
      <input
        type="text"
        value={item.keterangan}
        placeholder="—"
        onChange={(e) => onChangeItem(slotUid, item.uid, 'keterangan', e.target.value)}
        className="w-28 bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1.5 placeholder-slate-600 focus:outline-none focus:border-orange-500/60 transition-colors"
      />
      {/* + / − */}
      <div className="flex gap-1 shrink-0">
        <button
          onClick={() => onAddItem(slotUid)}
          title="Tambah produk lain di slot ini"
          className="w-6 h-6 rounded bg-orange-900/50 border border-orange-700/40 text-orange-400 text-xs hover:bg-orange-800/60 transition-colors flex items-center justify-center font-bold"
        >
          +
        </button>
        {!isOnly && (
          <button
            onClick={() => onRemoveItem(slotUid, item.uid)}
            title="Hapus baris produk ini"
            className="w-6 h-6 rounded bg-rose-900/40 border border-rose-700/40 text-rose-400 text-xs hover:bg-rose-900/60 transition-colors flex items-center justify-center font-bold"
          >
            −
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Slot Row ─────────────────────────────────────────────────────────────────
function SlotRow({
  slot,
  rowNo,
  onChangeItem,
  onAddItem,
  onRemoveItem,
  onRemoveSlot,
}: {
  slot: Slot;
  rowNo: number;
  onChangeItem: (slotUid: string, itemUid: string, field: string, value: string) => void;
  onAddItem: (slotUid: string) => void;
  onRemoveItem: (slotUid: string, itemUid: string) => void;
  onRemoveSlot: (slotUid: string) => void;
}) {
  const isFloor = slot.type === 'floor';
  const isMulti = slot.items.length > 1;

  return (
    <tr
      className={`border-b border-slate-700/40 align-top transition-colors hover:bg-slate-800/20 ${rowNo % 2 === 0 ? 'bg-slate-900/10' : ''} ${isFloor ? 'bg-violet-950/10' : ''}`}
    >
      {/* No */}
      <td className="py-2.5 px-3 text-center w-10">
        <span className="text-slate-500 text-xs font-sans">{rowNo}</span>
      </td>
      {/* Lokasi */}
      <td className="py-2.5 px-3 w-52 min-w-[180px] align-top">
        <div className="flex flex-col gap-1">
          {isFloor ? (
            <span className="font-sans text-xs text-violet-400 tracking-wide">
              LUAR-{String(rowNo).padStart(3, '0')}
            </span>
          ) : (
            <span className="font-sans text-xs text-orange-400 tracking-wide">{slot.id}</span>
          )}
          <div className="flex flex-wrap gap-1 items-center">
            {isFloor ? (
              <Badge color="violet">LUAR SLOT</Badge>
            ) : (
              <>
                <Badge color="blue">{slot.chamber}</Badge>
                <Badge color="teal">{slot.rack}</Badge>
                <span className="text-[11px] text-slate-500 font-sans">
                  {slot.plong}/{slot.sub}
                  {slot.level}
                </span>
              </>
            )}
            {isMulti && (
              <span className="text-[11px] bg-amber-900/50 text-amber-300 border border-amber-700/40 px-1.5 py-0.5 rounded font-sans font-bold">
                {slot.items.length} produk
              </span>
            )}
          </div>
          {isFloor && (
            <button
              onClick={() => onRemoveSlot(slot.uid)}
              className="text-[11px] text-rose-500 hover:text-rose-400 transition-colors text-left mt-0.5"
            >
              ✕ hapus
            </button>
          )}
        </div>
      </td>
      {/* Items */}
      <td className="py-2 px-2">
        {slot.items.map((item: Item, ii: number) => (
          <ItemRow
            key={item.uid}
            item={item}
            isFirst={ii === 0}
            isOnly={slot.items.length === 1}
            slotUid={slot.uid}
            onChangeItem={onChangeItem}
            onAddItem={onAddItem}
            onRemoveItem={onRemoveItem}
          />
        ))}
      </td>
    </tr>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function StockOpnameForm() {
  const [mode, setMode] = useState<string | null>(null);
  const [selectedRack, setSelectedRack] = useState('');
  const [selectedChamber, setSelectedChamber] = useState('');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [generated, setGenerated] = useState(false);
  const [petugas, setPetugas] = useState('');
  const [filterRack, setFilterRack] = useState('all');
  const [search, setSearch] = useState('');
  const [tanggal] = useState(() => new Date().toLocaleDateString('id-ID', { dateStyle: 'long' }));

  const allRacks = useMemo(
    () => Object.entries(RACKS).flatMap(([c, rs]) => rs.map((r) => ({ rack: r, chamber: c }))),
    [],
  );

  // Generate
  function handleGenerate() {
    let gen: Slot[] = [];
    if (mode === 'rack' && selectedRack) {
      const ch = Object.keys(RACKS).find((c) =>
        [...(RACKS[c as keyof typeof RACKS] || [])].some((r) => r === selectedRack),
      );
      gen = generateSlots([selectedRack], ch || null);
    } else if (mode === 'chamber' && selectedChamber) {
      gen = generateSlots(
        [...(RACKS[selectedChamber as keyof typeof RACKS] || [])],
        selectedChamber,
      );
    }
    setSlots(gen);
    setFilterRack('all');
    setGenerated(gen.length > 0);
  }

  // Item CRUD
  function handleChangeItem(slotUid: string, itemUid: string, field: string, value: string) {
    setSlots((prev) =>
      prev.map((s) =>
        s.uid !== slotUid
          ? s
          : {
              ...s,
              items: s.items.map((it) => (it.uid === itemUid ? { ...it, [field]: value } : it)),
            },
      ),
    );
  }
  function handleAddItem(slotUid: string) {
    setSlots((prev) =>
      prev.map((s) => (s.uid !== slotUid ? s : { ...s, items: [...s.items, emptyItem()] })),
    );
  }
  function handleRemoveItem(slotUid: string, itemUid: string) {
    setSlots((prev) =>
      prev.map((s) =>
        s.uid !== slotUid ? s : { ...s, items: s.items.filter((it) => it.uid !== itemUid) },
      ),
    );
  }

  // Floor slot CRUD
  function handleAddFloor() {
    setSlots((prev) => [
      ...prev,
      {
        uid: uid(),
        id: '',
        chamber: '',
        rack: '',
        plong: '',
        sub: 1,
        level: '',
        type: 'floor',
        items: [emptyItem()],
      },
    ]);
  }
  function handleRemoveSlot(slotUid: string) {
    setSlots((prev) => prev.filter((s) => s.uid !== slotUid));
  }

  // Filter
  const racksInView: string[] = useMemo(() => {
    if (mode === 'rack') return selectedRack ? [selectedRack] : [];
    if (mode === 'chamber')
      // di useMemo racksInView
      return [...(RACKS[selectedChamber as keyof typeof RACKS] ?? [])];
    return [];
  }, [mode, selectedRack, selectedChamber]);

  const filteredSlots = useMemo(
    () =>
      slots.filter((s) => {
        if (s.type === 'floor')
          return (
            search === '' ||
            s.items.some((it) => it.produk.toLowerCase().includes(search.toLowerCase()))
          );
        const matchRack = filterRack === 'all' || s.rack === filterRack;
        const matchSearch =
          search === '' ||
          s.id.toLowerCase().includes(search.toLowerCase()) ||
          s.items.some((it) => it.produk.toLowerCase().includes(search.toLowerCase()));
        return matchRack && matchSearch;
      }),
    [slots, filterRack, search],
  );

  // Stats
  const stats = useMemo(() => {
    const total = slots.filter((s) => s.type === 'slot').length;
    const filled = slots.filter(
      (s) => s.type === 'slot' && s.items.some((it) => it.produk.trim() !== ''),
    ).length;
    const totalItems = slots.reduce((a, s) => a + s.items.length, 0);
    const floorCount = slots.filter((s) => s.type === 'floor').length;
    return {
      total,
      filled,
      totalItems,
      floorCount,
      pct: total ? Math.round((filled / total) * 100) : 0,
    };
  }, [slots]);

  // Export CSV (flatten)
  function handleExportCSV() {
    const header = [
      'No',
      'Slot ID',
      'Tipe',
      'Chamber',
      'Rak',
      'Plong',
      'Sub-Level',
      'Produk',
      'QTY',
      'Satuan',
      'Kondisi',
      'Keterangan',
    ];
    const rows: (string | number)[][] = [];
    let no = 1;
    slots.forEach((s, si) => {
      s.items.forEach((it) => {
        rows.push([
          no++,
          s.type === 'floor' ? `LUAR-${String(si + 1).padStart(3, '0')}` : s.id,
          s.type === 'floor' ? 'LUAR SLOT' : 'SLOT',
          s.chamber,
          s.rack,
          s.plong,
          s.type !== 'floor' ? `${s.sub}${s.level}` : '',
          it.produk,
          it.qty,
          it.satuan,
          it.kondisi,
          it.keterangan,
        ]);
      });
    });
    const csv = [header, ...rows].map((r) => r.map((v) => `"${v}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-opname-${Date.now()}.csv`;
    a.click();
  }

  // Export Excel (per rak/chamber)
  function handleExportExcel() {
    const wb = XLSX.utils.book_new();

    // Group slots by rak/chamber
    const groupedByRack = new Map<string, Slot[]>();
    const floorSlots: Slot[] = [];

    slots.forEach((slot) => {
      if (slot.type === 'floor') {
        floorSlots.push(slot);
      } else {
        const key = `${slot.chamber}-${slot.rack}`;
        if (!groupedByRack.has(key)) {
          groupedByRack.set(key, []);
        }
        groupedByRack.get(key)!.push(slot);
      }
    });

    // Create summary sheet
    const summaryData: (string | number)[][] = [
      ['LAPORAN STOCK OPNAME'],
      [`Tanggal: ${tanggal}`],
      [`Petugas: ${petugas}`],
      [`Mode: ${mode === 'rack' ? 'Per Rak' : 'Per Chamber'}`],
      [],
      ['RINGKASAN'],
      ['Metrik', 'Nilai'],
      ['Total Slot', stats.total],
      ['Slot Terisi', stats.filled],
      ['Total Item', stats.totalItems],
      ['Luar Slot', stats.floorCount],
      ['% Completion', `${stats.pct}%`],
      [],
      ['DISTRIBUSI PER RAK/CHAMBER'],
      ['Rak/Chamber', 'Total Slot', 'Slot Terisi', 'Total Item'],
    ];

    // Add distribution data
    groupedByRack.forEach((racksSlots, key) => {
      const filled = racksSlots.filter((s) => s.items.some((it) => it.produk.trim() !== '')).length;
      const totalItems = racksSlots.reduce((a, s) => a + s.items.length, 0);
      summaryData.push([key, racksSlots.length, filled, totalItems]);
    });

    if (floorSlots.length > 0) {
      const filledFloor = floorSlots.filter((s) =>
        s.items.some((it) => it.produk.trim() !== ''),
      ).length;
      const totalItemsFloor = floorSlots.reduce((a, s) => a + s.items.length, 0);
      summaryData.push(['LUAR SLOT', floorSlots.length, filledFloor, totalItemsFloor]);
    }

    const summaryWs = XLSX.utils.aoa_to_sheet(summaryData);
    summaryWs['!cols'] = [{ wch: 25 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];
    XLSX.utils.book_append_sheet(wb, summaryWs, 'Ringkasan');

    // Create sheet for each rak/chamber
    groupedByRack.forEach((racksSlots, key) => {
      const rackData: (string | number)[][] = [
        [`STOCK OPNAME - ${key.toUpperCase()}`],
        [`Tanggal: ${tanggal}`],
        [`Petugas: ${petugas}`],
        [],
        ['No', 'Slot ID', 'Plong', 'Sub-Level', 'Produk', 'QTY', 'Satuan', 'Kondisi', 'Keterangan'],
      ];

      let no = 1;
      racksSlots.forEach((slot) => {
        slot.items.forEach((item) => {
          rackData.push([
            no++,
            slot.id,
            slot.plong,
            `${slot.sub}${slot.level}`,
            item.produk,
            item.qty || 0,
            item.satuan,
            item.kondisi,
            item.keterangan,
          ]);
        });
      });

      const ws = XLSX.utils.aoa_to_sheet(rackData);
      ws['!cols'] = [
        { wch: 5 },
        { wch: 15 },
        { wch: 10 },
        { wch: 12 },
        { wch: 25 },
        { wch: 8 },
        { wch: 12 },
        { wch: 12 },
        { wch: 20 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, `${key}`);
    });

    // Create sheet for luar slot if exists
    if (floorSlots.length > 0) {
      const floorData: (string | number)[][] = [
        ['STOCK OPNAME - LUAR SLOT'],
        [`Tanggal: ${tanggal}`],
        [`Petugas: ${petugas}`],
        [],
        ['No', 'ID Lokasi', 'Produk', 'QTY', 'Satuan', 'Kondisi', 'Keterangan'],
      ];

      let no = 1;
      floorSlots.forEach((slot, si) => {
        slot.items.forEach((item) => {
          floorData.push([
            no++,
            `LUAR-${String(si + 1).padStart(3, '0')}`,
            item.produk,
            item.qty || 0,
            item.satuan,
            item.kondisi,
            item.keterangan,
          ]);
        });
      });

      const ws = XLSX.utils.aoa_to_sheet(floorData);
      ws['!cols'] = [
        { wch: 5 },
        { wch: 15 },
        { wch: 25 },
        { wch: 8 },
        { wch: 12 },
        { wch: 12 },
        { wch: 20 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, 'Luar Slot');
    }

    const fileName = `stock-opname-${Date.now()}.xlsx`;
    XLSX.writeFile(wb, fileName);
  }

  // Reset isian slot (jaga floor)
  function handleResetSlots() {
    setSlots((prev) => prev.map((s) => (s.type === 'floor' ? s : { ...s, items: [emptyItem()] })));
  }

  return (
    <div
      className="min-h-screen bg-slate-950 text-slate-100"
      style={{ fontFamily: "'IBM Plex Mono',monospace" }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600&display=swap');
        *{box-sizing:border-box}
        ::-webkit-scrollbar{width:6px;height:6px}
        ::-webkit-scrollbar-track{background:#202024}
        ::-webkit-scrollbar-thumb{background:#3a3a40;border-radius:3px}
        .fade-in{animation:fi .3s ease forwards}
        @keyframes fi{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
        input[type=number]::-webkit-inner-spin-button{opacity:.4}
      `}</style>

      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20">
        <div className="max-w-screen-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded bg-orange-500/20 border border-orange-500/40 flex items-center justify-center">
              <ClipboardList size={16} strokeWidth={1.8} aria-hidden="true" />
            </div>
            <div>
              <div className="text-[11px] text-orange-400 font-semibold tracking-widest uppercase">
                WMS C3
              </div>
              <div className="text-sm font-semibold text-slate-100 leading-none mt-0.5">
                Form Stock Opname
              </div>
            </div>
          </div>
          <div className="text-xs text-slate-500 font-sans">{tanggal}</div>
        </div>
      </header>

      <main className="max-w-screen-2xl mx-auto px-4 py-6 space-y-5">
        {/* ─ Config ─ */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-5">
          <span className="text-[11px] font-sans text-slate-500 tracking-widest uppercase">
            Konfigurasi Opname
          </span>

          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <label className="text-xs text-slate-400 w-24 shrink-0">Petugas</label>
            <input
              type="text"
              value={petugas}
              onChange={(e) => setPetugas(e.target.value)}
              placeholder="Nama petugas..."
              className="bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-2 w-64 placeholder-slate-600 focus:outline-none focus:border-orange-500/60 transition-colors"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <label className="text-xs text-slate-400 w-24 shrink-0">Mode</label>
            <div className="flex gap-2">
              {[
                { val: 'rack', label: 'Per Rak', icon: '▦' },
                { val: 'chamber', label: 'Per Chamber', icon: '❄' },
              ].map((o) => (
                <button
                  key={o.val}
                  onClick={() => {
                    setMode(o.val);
                    setGenerated(false);
                    setSelectedRack('');
                    setSelectedChamber('');
                    setSlots([]);
                  }}
                  className={`px-4 py-2 rounded-lg border text-xs font-semibold transition-all ${
                    mode === o.val
                      ? 'bg-orange-500/20 border-orange-500/60 text-orange-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  {o.icon} {o.label}
                </button>
              ))}
            </div>
          </div>

          {mode === 'rack' && (
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center fade-in">
              <label className="text-xs text-slate-400 w-24 shrink-0">Pilih Rak</label>
              <div className="flex flex-wrap gap-2">
                {allRacks.map(({ rack, chamber }) => (
                  <button
                    key={rack}
                    onClick={() => {
                      setSelectedRack(rack);
                      setGenerated(false);
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-sans font-semibold transition-all ${
                      selectedRack === rack
                        ? 'bg-orange-500/20 border-orange-500/60 text-orange-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    {chamber}.{rack}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'chamber' && (
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center fade-in">
              <label className="text-xs text-slate-400 w-24 shrink-0">Pilih Chamber</label>
              <div className="flex gap-2">
                {CHAMBERS.map((ch) => (
                  <button
                    key={ch}
                    onClick={() => {
                      setSelectedChamber(ch);
                      setGenerated(false);
                    }}
                    className={`px-4 py-2 rounded-lg border text-xs font-sans font-bold transition-all ${
                      selectedChamber === ch
                        ? 'bg-blue-500/20 border-blue-500/60 text-blue-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-600'
                    }`}
                  >
                    ❄ {ch}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode && (
            <div className="pt-1">
              <button
                onClick={handleGenerate}
                disabled={mode === 'rack' ? !selectedRack : !selectedChamber}
                className="px-5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-950 text-xs font-bold transition-all font-sans"
              >
                ▶ Generate Daftar Slot
              </button>
            </div>
          )}
        </div>

        {/* ─ Legend ─ */}
        {generated && (
          <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[11px] text-slate-500 fade-in px-1">
            <span>
              <span className="text-orange-400 font-bold font-sans">+</span> di ujung baris = tambah
              produk ke-2, ke-3, dst. dalam slot yang sama
            </span>
            <span>
              <Badge color="violet">LUAR SLOT</Badge> = stok di luar lokasi slot (lantai, area
              transit, dll.)
            </span>
          </div>
        )}

        {/* ─ Table ─ */}
        {generated && slots.length > 0 && (
          <div className="fade-in space-y-4">
            {/* Stats + filter */}
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs flex flex-wrap gap-2">
                  <span>
                    <span className="text-slate-500">Slot: </span>
                    <span className="text-orange-400 font-bold">{stats.total}</span>
                  </span>
                  <span className="text-slate-700">|</span>
                  <span>
                    <span className="text-slate-500">Terisi: </span>
                    <span className="text-teal-400 font-bold">{stats.filled}</span>
                  </span>
                  <span className="text-slate-700">|</span>
                  <span>
                    <span className="text-slate-500">Total item: </span>
                    <span className="text-amber-400 font-bold">{stats.totalItems}</span>
                  </span>
                  {stats.floorCount > 0 && (
                    <>
                      <span className="text-slate-700">|</span>
                      <span>
                        <span className="text-slate-500">Luar slot: </span>
                        <span className="text-violet-400 font-bold">{stats.floorCount}</span>
                      </span>
                    </>
                  )}
                  <span className="text-slate-700">|</span>
                  <span
                    className={`font-bold ${stats.pct === 100 ? 'text-teal-400' : 'text-amber-400'}`}
                  >
                    {stats.pct}%
                  </span>
                </div>
                <div className="w-24 h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-orange-500 to-teal-400 transition-all"
                    style={{ width: `${stats.pct}%` }}
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari slot / produk..."
                  className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-1.5 w-44 placeholder-slate-600 focus:outline-none focus:border-orange-500/60 transition-colors"
                />
                {racksInView.length > 1 && (
                  <select
                    value={filterRack}
                    onChange={(e) => setFilterRack(e.target.value)}
                    className="bg-slate-800 border border-slate-700 text-slate-300 text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-orange-500/60 transition-colors"
                  >
                    <option value="all">Semua Rak</option>
                    {racksInView.map((r) => (
                      <option key={r} value={r}>
                        Rak {r}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Table */}
            <div className="rounded-xl border border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full" style={{ fontFamily: "'IBM Plex Sans',sans-serif" }}>
                  <thead>
                    <tr className="bg-slate-800/80 border-b border-slate-700">
                      <th className="py-2.5 px-3 text-left text-[11px] font-sans text-slate-500 uppercase tracking-wider w-10">
                        #
                      </th>
                      <th className="py-2.5 px-3 text-left text-[11px] font-sans text-slate-500 uppercase tracking-wider w-48">
                        Lokasi
                      </th>
                      <th className="py-2.5 px-2 text-left text-[11px] font-sans text-slate-500 uppercase tracking-wider">
                        Produk
                        <span className="ml-1 text-[11px] text-slate-600 normal-case font-normal">
                          · QTY · Satuan · Kondisi · Keterangan
                        </span>
                        <span className="ml-2 text-orange-700 normal-case font-normal text-[11px]">
                          [ + tambah produk dalam slot ]
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSlots.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-12 text-center text-slate-600 text-xs">
                          Tidak ada slot sesuai filter
                        </td>
                      </tr>
                    ) : (
                      filteredSlots.map((slot, i) => (
                        <SlotRow
                          key={slot.uid}
                          slot={slot}
                          rowNo={i + 1}
                          onChangeItem={handleChangeItem}
                          onAddItem={handleAddItem}
                          onRemoveItem={handleRemoveItem}
                          onRemoveSlot={handleRemoveSlot}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* ─ Tambah Luar Slot ─ */}
            <div className="bg-violet-950/30 border border-violet-800/40 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-violet-300 mb-0.5">
                  Produk di Luar Slot
                </div>
                <div className="text-[11px] text-slate-500">
                  Stok yang tidak berada di slot rak — lantai, area transit, staging, dsb. Bisa
                  ditambah lebih dari satu baris.
                </div>
              </div>
              <button
                onClick={handleAddFloor}
                className="px-4 py-2 rounded-lg bg-violet-500/20 border border-violet-500/40 text-violet-300 text-xs font-bold hover:bg-violet-500/30 transition-all whitespace-nowrap shrink-0"
              >
                + Tambah Baris Luar Slot
              </button>
            </div>

            {/* Actions */}
            <div className="flex gap-3 justify-between items-center pt-1">
              <button
                onClick={handleResetSlots}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-400 text-xs hover:border-rose-700/60 hover:text-rose-400 transition-all"
              >
                ✕ Reset Isian Slot
              </button>
              <div className="flex gap-2">
                <button
                  onClick={handleExportCSV}
                  className="px-4 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold hover:border-teal-600/60 hover:text-teal-300 transition-all"
                >
                  ↓ Export CSV
                </button>
                <button
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-lg bg-orange-500/20 border border-orange-500/40 text-orange-300 text-xs font-semibold hover:bg-orange-500/30 transition-all"
                >
                  ⎙ Cetak
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Empty state */}
        {!generated && (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <div className="text-4xl mb-3 opacity-20">❄</div>
            <div className="text-slate-600 text-sm">
              Pilih mode dan rak/chamber, lalu klik{' '}
              <span className="text-slate-500">Generate Daftar Slot</span>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
