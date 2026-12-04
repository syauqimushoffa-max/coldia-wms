'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import * as XLSX from 'xlsx';
import { apiGet, apiPost, rpc } from '@/lib/api';
import type { Category, Product, PalletSlot, Owner } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { printLabel, printMultipleLabels } from '@/lib/printLabel';
import { useChamber } from '@/context/ChamberContext';
import LoadingState from '@/components/LoadingState';
import { getAddressFields, parseAddress } from '@/lib/addressUtils';
import { useOpenOpname } from '@/lib/useOpenOpname';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import {
  Package,
  Layers,
  FileSpreadsheet,
  Check,
  X,
  Printer,
  Trash2,
  Info,
  RotateCcw,
  Download,
  Upload,
  Plus,
  CheckCircle2,
  ScanLine,
  MapPin,
} from 'lucide-react';

function genSerial() {
  return (
    'SN' +
    Date.now().toString(36).toUpperCase() +
    Math.random().toString(36).substr(2, 3).toUpperCase()
  );
}

function normalizeProdName(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getExcelVal(row: Record<string, unknown>, keys: string[]): unknown {
  const rowKeys = Object.keys(row);
  for (const k of keys) {
    const found = rowKeys.find((rk) => rk.trim().toLowerCase() === k);
    if (found !== undefined && row[found] !== '' && row[found] != null) return row[found];
  }
  return null;
}

function excelCellToDateStr(val: unknown): string {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return format(val, 'yyyy-MM-dd');
  }
  if (typeof val === 'number') {
    const parsed = (XLSX as any).SSF?.parse_date_code?.(val);
    if (parsed) {
      const dt = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d));
      return format(dt, 'yyyy-MM-dd');
    }
  }
  if (typeof val === 'string') return val.trim();
  return '';
}

// ─── Types ────────────────────────────────────────────────────────────────────
interface MultiSlotEntry {
  id: string;
  slotId: string;
  slotAddress: string;
  qty: string;
  serialNo: string;
}

interface ExcelImportRow {
  id: string;
  rowNum: number;
  skuRaw: string;
  addressRaw: string;
  productNameRaw: string;
  unit: string;
  qty: string;
  notes: string;
  expDate: string;
  batchNo: string;
  status: 'release' | 'hold' | 'damage';
  matchedProduct: Product | null;
  matchedSlot: PalletSlot | null;
  serialNo: string;
  errors: string[];
}

// ─── FormField ────────────────────────────────────────────────────────────────
function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label
        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
        style={{ color: 'var(--dim)' }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}

// ─── ProductSpecForm props ────────────────────────────────────────────────────
interface ProductSpecFormProps {
  chamberLabel: string;
  categories: Category[];
  products: Product[];
  catId: string;
  onCatChange: (cid: string) => void;
  prodId: string;
  onProdSelect: (pid: string) => void;
  prodName: string;
  setProdName: (v: string) => void;
  unit: string;
  prodCode: string;
  setProdCode: (v: string) => void;
  setUnit: (v: string) => void;
  expDate: string;
  setExpDate: (v: string) => void;
  batchNo: string;
  setBatchNo: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  prodStatus: 'release' | 'hold' | 'damage';
  setProdStatus: (v: 'release' | 'hold' | 'damage') => void;
  owners: Owner[];
  ownerId: string;
  setOwnerId: (v: string) => void;
  isPreOrdered: boolean;
  setIsPreOrdered: (v: boolean) => void;
  scanBanner: { name: string; detail: string } | null;
  onScanBannerClose: () => void;
}

// ─── ProductSpecForm ──────────────────────────────────────────────────────────
function ProductSpecForm({
  chamberLabel,
  categories,
  products,
  catId,
  onCatChange,
  prodId,
  onProdSelect,
  prodName,
  setProdName,
  unit,
  setUnit,
  prodCode,
  setProdCode,
  expDate,
  setExpDate,
  batchNo,
  setBatchNo,
  notes,
  setNotes,
  prodStatus,
  setProdStatus,
  owners,
  ownerId,
  setOwnerId,
  isPreOrdered,
  setIsPreOrdered,
  scanBanner,
  onScanBannerClose,
}: ProductSpecFormProps) {
  const [prodSearch, setProdSearch] = useState('');
  const [prodDropdownOpen, setProdDropdownOpen] = useState(false);

  const filteredProdsForSearch = products.filter((p) => {
    if (catId && p.category_id !== catId) return false;
    if (prodSearch) {
      const q = prodSearch.toLowerCase();
      return p.sku?.toLowerCase().includes(q) || p.name.toLowerCase().includes(q);
    }
    return true;
  });

  const productsForCategory = catId ? products.filter((p) => p.category_id === catId) : products;

  return (
    <>
      {scanBanner && (
        <div
          className="flex items-center gap-3 p-3 rounded-lg mb-3"
          style={{
            background: 'rgba(0,255,157,.06)',
            border: '1px solid rgba(0,255,157,.25)',
          }}
        >
          <CheckCircle2 size={20} className="text-emerald-400" />
          <div className="flex-1">
            <div className="font-semibold text-sm">{scanBanner.name}</div>
            <div className="text-xs" style={{ color: 'var(--dim)' }}>
              {scanBanner.detail}
            </div>
          </div>
          <button
            type="button"
            onClick={onScanBannerClose}
            className="text-xs px-2 py-1 rounded inline-flex items-center justify-center"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <FormField label="Gudang">
          <input value={chamberLabel} readOnly className="form-input w-full" />
        </FormField>

        <FormField label="Kategori Produk *">
          <select
            value={catId}
            onChange={(e) => onCatChange(e.target.value)}
            required
            className="form-input w-full cursor-pointer"
          >
            <option value="" style={{ color: 'var(--activetext)' }}>
              -- Pilih Kategori --
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="Cari Produk atau SKU">
          <div className="relative">
            <input
              type="text"
              value={prodSearch}
              onChange={(e) => {
                setProdSearch(e.target.value);
                setProdDropdownOpen(true);
              }}
              onFocus={() => setProdDropdownOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setProdDropdownOpen(false);
              }}
              onBlur={() => setTimeout(() => setProdDropdownOpen(false), 150)}
              placeholder="Cari SKU / nama..."
              className="form-input w-full"
            />
            {prodSearch && (
              <button
                type="button"
                onClick={() => {
                  setProdSearch('');
                  setProdDropdownOpen(false);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded inline-flex items-center justify-center transition-colors hover:bg-white/5"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
                aria-label="Bersihkan pencarian"
              >
                <X size={13} />
              </button>
            )}
            {prodDropdownOpen && prodSearch && filteredProdsForSearch.length > 0 && (
              <div
                className="absolute top-full left-0 right-0 z-50 mt-1 rounded-md shadow-lg"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--border)',
                  maxHeight: '340px',
                  overflowY: 'auto',
                }}
              >
                {filteredProdsForSearch.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onProdSelect(p.id);
                      setProdSearch('');
                      setProdDropdownOpen(false);
                    }}
                    className="w-full text-left px-3 py-2 transition-all border-b"
                    style={{
                      borderColor: 'var(--border)',
                      background: 'transparent',
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.background =
                        'rgb(var(--accent-rgb) / .1)';
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.background = 'transparent';
                    }}
                  >
                    <div className="text-xs font-semibold">{p.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                      {p.sku ? `SKU: ${p.sku}` : 'No SKU'} {' · '} {(p as any).category_name || '—'}
                    </div>
                  </button>
                ))}
              </div>
            )}
            {prodDropdownOpen && prodSearch && filteredProdsForSearch.length === 0 && (
              <div
                className="absolute top-full left-0 right-0 z-50 mt-1 rounded-md"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="px-3 py-2 text-xs text-center" style={{ color: 'var(--dim)' }}>
                  Produk tidak ditemukan
                </div>
              </div>
            )}
          </div>
        </FormField>

        <FormField label="Daftar Produk">
          <select
            value={prodId}
            onChange={(e) => onProdSelect(e.target.value)}
            className="form-input w-full cursor-pointer"
          >
            <option value="">-- Pilih dari Daftar Produk --</option>
            {productsForCategory.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.sku ? ` (${p.sku})` : ''}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="Nama Produk *">
          <input
            value={prodName ? `${prodName}${prodCode ? ` - ${prodCode}` : ''}` : ''}
            required
            readOnly
            className="form-input w-full"
            placeholder="— Terisi otomatis saat pilih produk —"
            title={'Terisi otomatis saat pilih produk'}
          />
        </FormField>

        <FormField label="Satuan *">
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="form-input w-full cursor-pointer"
          >
            {['Karton', 'Pack', 'Pcs', 'Kg', 'Paket'].map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </FormField>

        <FormField label="Expired Date *">
          <input
            type="date"
            value={expDate}
            onChange={(e) => setExpDate(e.target.value)}
            required
            className="form-input w-full date-white"
          />
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {[8, 9, 10, 11, 12].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  const base = new Date();
                  base.setMonth(base.getMonth() + m);
                  setExpDate(format(base, 'yyyy-MM-dd'));
                }}
                className="px-2 py-0.5 rounded text-[11px] font-bold tracking-wide transition-all"
                style={{
                  background: 'rgb(var(--accent-rgb) / .08)',
                  border: '1px solid rgb(var(--accent-rgb) / .3)',
                  color: 'var(--accent)',
                }}
              >
                +{m}m
              </button>
            ))}
          </div>
        </FormField>

        <FormField label="No. Batch">
          <input
            value={batchNo}
            onChange={(e) => setBatchNo(e.target.value)}
            placeholder="(opsional)"
            className="form-input w-full"
          />
        </FormField>

        <FormField label="Status Product *">
          <select
            value={prodStatus}
            onChange={(e) => setProdStatus(e.target.value as 'release' | 'hold' | 'damage')}
            className="form-input w-full cursor-pointer"
          >
            <option value="release">Release</option>
            <option value="hold">Hold</option>
            <option value="damage">Damage</option>
          </select>
        </FormField>

        <FormField label="Pemilik Barang *">
          <select
            value={ownerId}
            onChange={(e) => setOwnerId(e.target.value)}
            required
            className="form-input w-full cursor-pointer"
          >
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.name}
                {o.is_default ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </FormField>

        <FormField label="No. Ref *">
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            required
            placeholder="(No. Transfer  / No. Batch / No. PO / No. DO /dsb)"
            className="form-input w-full"
            title={'Masukkan referensi atau asal produk'}
          />
        </FormField>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={isPreOrdered}
            onChange={(e) => setIsPreOrdered(e.target.checked)}
            className="w-4 h-4"
          />
          <span
            className="text-xs inline-flex items-center gap-1.5"
            title={
              isPreOrdered ? 'Barang sudah dipesan / langsung dikeluarkan' : 'Barang belum dipesan'
            }
            style={{ color: isPreOrdered ? 'var(--accent)' : 'var(--dim)' }}
          >
            <Package size={13} /> Pre Ordered
          </span>
        </label>
        <div className="sm:col-span-2 lg:col-span-3"></div>
      </div>
    </>
  );
}

// ─── SlotFilter props ─────────────────────────────────────────────────────────
interface SlotFilterProps {
  addressFields: { key: string; label: string; opts: string[] }[];
  dynFilter: Record<string, string>;
  onFilterChange: (key: string, val: string) => void;
  onResetFilter: () => void;
  showSlotsForMulti: false;
  displaySlots: PalletSlot[];
  slotKey: string;
  onSlotChange: (id: string) => void;
  slotLabel: (s: PalletSlot) => string;
}

interface SlotFilterMultiProps {
  addressFields: { key: string; label: string; opts: string[] }[];
  dynFilter: Record<string, string>;
  onFilterChange: (key: string, val: string) => void;
  onResetFilter: () => void;
  showSlotsForMulti: true;
  availableSlotsForMulti: PalletSlot[];
  multiSlotKey: string;
  onMultiSlotChange: (id: string) => void;
  multiQty: string;
  onMultiQtyChange: (v: string) => void;
  onAddEntry: () => void;
  slotLabel: (s: PalletSlot) => string;
}

type SlotFilterAllProps = SlotFilterProps | SlotFilterMultiProps;

// ─── SlotFilter ───────────────────────────────────────────────────────────────
function SlotFilter(props: SlotFilterAllProps) {
  const { addressFields, dynFilter, onFilterChange, onResetFilter } = props;

  return (
    <>
      {addressFields.length > 0 ? (
        <div
          className={`grid grid-cols-2 sm:grid-cols-${Math.min(addressFields.length, 4)} gap-2 mb-2`}
        >
          {addressFields.map((f) => (
            <div key={f.key}>
              <label
                className="block text-[11px] uppercase tracking-widest mb-1"
                style={{ color: 'var(--dim)' }}
              >
                {f.label}
              </label>
              <select
                value={dynFilter[f.key] || ''}
                onChange={(e) => onFilterChange(f.key, e.target.value)}
                className="form-input w-full"
              >
                <option value="">Semua</option>
                {f.opts.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-[11px] mb-2" style={{ color: 'var(--dim)' }}>
          Filter tidak tersedia untuk format alamat chamber ini.
        </div>
      )}

      {props.showSlotsForMulti ? (
        <div className="flex gap-2 items-end flex-wrap">
          <div className="flex-1 min-w-[200px]">
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Slot Tujuan{' '}
              <span className="font-sans" style={{ color: 'var(--dim)' }}>
                ({props.availableSlotsForMulti.filter((s) => s.item_count === 0).length} kosong)
              </span>
            </label>
            <select
              value={props.multiSlotKey}
              onChange={(e) => props.onMultiSlotChange(e.target.value)}
              className="form-input w-full"
            >
              <option value="">-- Pilih Slot --</option>
              {props.availableSlotsForMulti.filter((s) => s.item_count === 0).length > 0 && (
                <optgroup label="── Kosong ──">
                  {props.availableSlotsForMulti
                    .filter((s) => s.item_count === 0)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {props.slotLabel(s)}
                      </option>
                    ))}
                </optgroup>
              )}
              {props.availableSlotsForMulti.filter((s) => s.item_count > 0).length > 0 && (
                <optgroup label="── Sudah Ada Produk ──">
                  {props.availableSlotsForMulti
                    .filter((s) => s.item_count > 0)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {props.slotLabel(s)}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </div>
          <div style={{ width: '100px' }}>
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Qty *
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={props.multiQty}
              onChange={(e) => props.onMultiQtyChange(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              className="form-input w-full"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  props.onAddEntry();
                }
              }}
            />
          </div>
          <button
            type="button"
            onClick={props.onAddEntry}
            className="px-4 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .1)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            + Tambah
          </button>
          <button
            type="button"
            onClick={onResetFilter}
            className="px-3 py-2 rounded text-xs"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            ↺ Reset Filter
          </button>
        </div>
      ) : (
        <div className="flex gap-2 items-center">
          <div className="flex-1">
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Alamat Pallet
            </label>
            <select
              value={props.slotKey}
              onChange={(e) => props.onSlotChange(e.target.value)}
              required
              className="form-input w-full"
            >
              <option value="">-- Pilih Slot --</option>
              {props.displaySlots.filter((s) => s.item_count === 0).length > 0 && (
                <optgroup label="── Kosong ──">
                  {props.displaySlots
                    .filter((s) => s.item_count === 0)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {props.slotLabel(s)}
                      </option>
                    ))}
                </optgroup>
              )}
              {props.displaySlots.filter((s) => s.item_count > 0).length > 0 && (
                <optgroup label="── Sudah Ada Produk ──">
                  {props.displaySlots
                    .filter((s) => s.item_count > 0)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {props.slotLabel(s)}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
          </div>
          <button
            type="button"
            onClick={onResetFilter}
            className="mt-4 px-3 py-2 rounded text-xs"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            ↺ Reset
          </button>
        </div>
      )}
    </>
  );
}

// ─── InboundPage ──────────────────────────────────────────────────────────────
export default function InboundPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, warehouseCode, userRole } = useChamber();
  const isOperator = userRole === 'operator';
  const isSuperadmin = userRole === 'superadmin';

  const [inputMode, setInputMode] = useState<'single' | 'multi' | 'excel'>('single');

  // Form produk (shared)
  const [catId, setCatId] = useState('');
  const [prodId, setProdId] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCode, setProdCode] = useState('');
  const [sku, setSku] = useState('');
  const [unit, setUnit] = useState('Karton');
  const [expDate, setExpDate] = useState('');
  const [batchNo, setBatchNo] = useState('');
  const [notes, setNotes] = useState('');
  const [prodStatus, setProdStatus] = useState<'release' | 'hold' | 'damage'>('release');
  const [isPreOrdered, setIsPreOrdered] = useState(false);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const ownerCode = owners.find((o) => o.id === ownerId)?.code ?? '';

  // Single mode
  const [qty, setQty] = useState('');
  const [slotKey, setSlotKey] = useState('');
  const [saving, setSaving] = useState(false);
  const isSubmittingRef = useRef(false);
  const opnameGate = useOpnameGate();
  // Aksi yang diminta saat gate memunculkan dialog — dipakai saat user klik
  // "Lanjutkan Transaksi" agar aksi yang dipicu ulang tetap yang belum sempat jalan.
  const pendingActionRef = useRef<null | (() => void)>(null);

  // Multi mode
  const [multiEntries, setMultiEntries] = useState<MultiSlotEntry[]>([]);
  const [multiSlotKey, setMultiSlotKey] = useState('');
  const [multiQty, setMultiQty] = useState('');
  const [multiSaving, setMultiSaving] = useState(false);
  const [multiResult, setMultiResult] = useState<
    {
      serialNo: string;
      address: string;
      qty: number;
      success: boolean;
      message?: string;
    }[]
  >([]);
  const [showMultiResult, setShowMultiResult] = useState(false);

  // Excel import mode
  const [excelFileName, setExcelFileName] = useState('');
  const [excelRows, setExcelRows] = useState<ExcelImportRow[]>([]);
  const [excelParsing, setExcelParsing] = useState(false);
  const [excelImporting, setExcelImporting] = useState(false);
  const [excelResult, setExcelResult] = useState<
    {
      serialNo: string;
      address: string;
      produk: string;
      kategori: string;
      qty: number;
      unit: string;
      expDate: string;
      status: 'release' | 'hold' | 'damage';
      batchNo: string;
      success: boolean;
      message?: string;
    }[]
  >([]);
  const [showExcelResult, setShowExcelResult] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);

  // Data
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [allSlots, setAllSlots] = useState<PalletSlot[]>([]);
  const [scanBanner, setScanBanner] = useState<{
    name: string;
    detail: string;
  } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Filter slot
  const [dynFilter, setDynFilter] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<any[]>([]);
  const [histSearch, setHistSearch] = useState('');

  const addressFields = getAddressFields(activeChamber?.layout_config?.type || null, allSlots);

  // Info Slot Pilihan di Single Mode
  const selectedSlotInfo = useMemo(() => {
    return slotKey ? allSlots.find((x) => x.id === slotKey) : null;
  }, [slotKey, allSlots]);

  const loadSlots = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/pallet-slots', { chamber_id: activeChamber.id });
    setAllSlots(data || []);
  }, [activeChamber]);

  const loadHistory = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/transactions', {
      type: 'IN',
      chamber_id: activeChamber.id,
      limit: '50',
    });
    setHistory(data || []);
  }, [activeChamber]);

  const loadData = useCallback(async () => {
    if (!activeChamber) return;
    const [cats, prods, ownerRows] = await Promise.all([
      apiGet('/api/categories'),
      apiGet('/api/products', { with_category: 'true', active: 'true' }),
      // Hanya pemilik yang terdaftar di lokasi chamber aktif (Admin — Setup Chamber).
      apiGet('/api/owners', { active: 'true', location_id: activeChamber.location_id }),
    ]);
    const ownerList: Owner[] = ownerRows || [];
    setOwners(ownerList);
    setOwnerId((cur) =>
      cur && ownerList.some((o) => o.id === cur)
        ? cur
        : ownerList.find((o) => o.is_default)?.id || ownerList[0]?.id || '',
    );
    setCategories(cats || []);
    setProducts(prods || []);
    await loadSlots();
    await loadHistory();
  }, [activeChamber, loadSlots, loadHistory]);

  useEffect(() => {
    if (activeChamber) {
      loadData();
      setDynFilter({});
      setSlotKey('');
      setMultiEntries([]);
      setExcelRows([]);
      setExcelFileName('');
      setShowExcelResult(false);
      setExcelResult([]);
    }
  }, [activeChamber, loadData]);

  useEffect(() => {
    if (inputMode === 'excel' && !isSuperadmin) {
      setInputMode('single');
    }
  }, [inputMode, isSuperadmin]);

  // ── Filter slot display ──
  const displaySlots = allSlots.filter((s) => {
    const cfg = activeChamber?.layout_config;
    const type = cfg?.type || 'legacy';
    if (type === 'legacy') {
      const parts = s.address.split('.');
      const slotRack = parts[1];
      const slotPlong = parts[2];
      const slotSub = parts[3]?.[0];
      const slotLevel = parts[3]?.slice(1);
      if (dynFilter['rack'] && slotRack !== dynFilter['rack']) return false;
      if (dynFilter['plong'] && slotPlong !== dynFilter['plong'].padStart(2, '0')) return false;
      if (dynFilter['level'] && slotLevel !== dynFilter['level']) return false;
      if (dynFilter['sub'] && slotSub !== dynFilter['sub']) return false;
      return true;
    }
    const parsed = parseAddress(s.address, type);
    return Object.entries(dynFilter).every(([k, val]) => {
      if (!val) return true;
      const parsedKey = k === 'row' ? 'baris' : k;
      return parsed[parsedKey] === val;
    });
  });

  const availableSlotsForMulti = displaySlots.filter(
    (s) => !multiEntries.find((e) => e.slotId === s.id),
  );

  function slotLabel(s: PalletSlot) {
    if (s.item_count === 0) return `${s.address}  —  Kosong`;
    return `${s.address}  —  ${s.item_count} produk · ${s.total_qty} qty`;
  }

  function onProdSelect(pid: string) {
    setProdId(pid);
    const p = products.find((x) => x.id === pid);
    if (!p) {
      setProdName('');
      setProdCode('');
      setSku('');
      return;
    }
    setProdName(p.name);
    setUnit(p.default_unit);
    setProdCode(p.sku ?? '');
    setSku(p.sku || '');
    if (!catId) {
      setCatId(p.category_id || '');
    }
  }

  function onCatChange(cid: string) {
    setCatId(cid);
    const selectedProduct = products.find((p) => p.id === prodId);
    if (selectedProduct && cid && selectedProduct.category_id !== cid) {
      setProdId('');
      setProdName('');
      setProdCode('');
      setSku('');
    }
  }

  function onScanBannerClose() {
    setScanBanner(null);
    setCatId('');
    setProdCode('');
    setProdName('');
  }

  function onScanResult(prod: Product) {
    setCatId(prod.category_id || '');
    setProdId(prod.id);
    setProdName(prod.name);
    setUnit(prod.default_unit);
    setProdCode(prod.id);
    setSku(prod.sku || '');
    setScanBanner({
      name: prod.name,
      detail: `${(prod as any).category_name || ''} · SKU: ${prod.sku || '—'}`,
    });
    setScannerOpen(false);
  }

  function handleFilterChange(key: string, val: string) {
    setDynFilter((prev) => ({ ...prev, [key]: val }));
    setSlotKey('');
    setMultiSlotKey('');
  }

  function handleResetFilter() {
    setDynFilter({});
    setSlotKey('');
    setMultiSlotKey('');
  }

  function validateProdFields(): boolean {
    if (!catId || !prodName || !expDate || !notes.trim()) {
      alert('Isi Kategori, Nama Produk, Expired Date, dan No. Transfer terlebih dahulu');
      return false;
    }
    if (!activeChamber) {
      alert('Pilih chamber terlebih dahulu');
      return false;
    }
    return true;
  }

  async function confirmMixedOwner(slotIds: string[]): Promise<boolean> {
    const uniqueIds = Array.from(new Set(slotIds.filter(Boolean)));
    const mixed: string[] = [];
    for (const slotId of uniqueIds) {
      const rows = (await apiGet('/api/inventory', { slot_id: slotId, qty_gt: '0' })) as Array<{
        owner_id?: string;
        owner_code?: string | null;
        address?: string;
      }>;
      const other = (rows || []).filter((r) => r.owner_id && r.owner_id !== ownerId);
      if (other.length > 0) {
        const codes = Array.from(new Set(other.map((r) => r.owner_code || '?'))).join(', ');
        mixed.push(`${other[0].address ?? slotId} (sudah berisi milik ${codes})`);
      }
    }
    if (mixed.length === 0) return true;
    return confirm(
      `Peringatan: palet campuran pemilik tidak dianjurkan.\n\n${mixed.join('\n')}\n\nTetap lanjutkan?`,
    );
  }

  // ── SINGLE MODE submit ──
  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (isSubmittingRef.current) return;
    if (!catId || !prodName || !qty || !expDate || !slotKey || !notes.trim()) {
      alert('Isi semua field wajib termasuk No. Transfer');
      return;
    }
    if (!activeChamber) {
      alert('Pilih chamber terlebih dahulu');
      return;
    }
    if (!ownerId) {
      alert('Pilih Pemilik Barang terlebih dahulu');
      return;
    }
    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSubmit();
      return;
    }

    isSubmittingRef.current = true;
    setSaving(true);

    try {
      if (!(await confirmMixedOwner([slotKey]))) return;

      const slot = allSlots.find((s) => s.id === slotKey);
      if (!slot) {
        alert('Slot tidak valid');
        return;
      }

      const sn = genSerial();
      const { data, error } = await rpc('process_inbound', {
        p_serial_no: sn,
        p_slot_id: slot.id,
        p_address: slot.address,
        p_product_id: prodId || null,
        p_category_id: catId,
        p_product_name: prodName,
        p_qty: parseInt(qty),
        p_unit: unit,
        p_exp_date: expDate,
        p_batch_no: batchNo || null,
        p_notes: notes || null,
        p_warehouse: warehouseCode,
        p_chamber_id: activeChamber.id,
        p_created_by: (session?.user as any)?.id || null,
        p_status: prodStatus,
        p_owner_id: ownerId || null,
        p_sku: prodCode || null,
      });

      if (error) {
        alert('Gagal proses: ' + error.message);
        return;
      }
      const result = data as {
        success: boolean;
        message?: string;
        inventory_id?: string;
        serial_no?: string;
        is_duplicate?: boolean;
      };
      if (!result.success) {
        alert(result.is_duplicate ? `${result.message}` : `Gagal: ${result.message}`);
        return;
      }

      try {
        const catName = categories.find((c) => c.id === catId)?.name || '';
        printLabel({
          serialNo: result.serial_no || sn,
          gudang: chamberLabel,
          produk: prodName,
          qty: parseInt(qty),
          satuan: unit,
          exp: expDate,
          status: prodStatus,
          alamat: slot.address,
          batch: batchNo,
          kategori: catName,
          pemilik: ownerCode,
          isPreOrdered,
          created_by: session?.user?.name || session?.user?.email || '-',
          printed_by: session?.user?.name || session?.user?.email || '-',
        });
      } catch (err) {
        console.warn('Print gagal:', err);
      }

      resetForm();
      await loadSlots();
      await loadHistory();
      alert('Barang masuk berhasil dicatat.');
    } catch (err: any) {
      console.error('Error saat submit barang masuk:', err);
      alert('Terjadi kesalahan sistem: ' + (err?.message || err));
    } finally {
      isSubmittingRef.current = false;
      setSaving(false);
    }
  }

  // ── MULTI MODE: tambah entry ──
  function addMultiEntry() {
    if (!validateProdFields()) return;
    if (!multiSlotKey) {
      alert('Pilih slot terlebih dahulu');
      return;
    }
    if (!multiQty || parseInt(multiQty) < 1) {
      alert('Isi qty yang valid');
      return;
    }
    const slot = allSlots.find((s) => s.id === multiSlotKey);
    if (!slot) return;
    setMultiEntries((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        slotId: slot.id,
        slotAddress: slot.address,
        qty: multiQty,
        serialNo: genSerial(),
      },
    ]);
    setMultiSlotKey('');
    setMultiQty('');
  }

  function removeMultiEntry(id: string) {
    setMultiEntries((prev) => prev.filter((e) => e.id !== id));
  }

  function updateMultiEntryQty(id: string, qty: string) {
    setMultiEntries((prev) => prev.map((e) => (e.id === id ? { ...e, qty } : e)));
  }

  function regenerateSerial(id: string) {
    setMultiEntries((prev) => prev.map((e) => (e.id === id ? { ...e, serialNo: genSerial() } : e)));
  }

  // ── MULTI MODE: submit semua ──
  async function handleMultiSubmit() {
    if (isSubmittingRef.current) return;
    if (!validateProdFields()) return;
    if (multiEntries.length === 0) {
      alert('Tambahkan minimal 1 slot');
      return;
    }
    if (!ownerId) {
      alert('Pilih Pemilik Barang terlebih dahulu');
      return;
    }
    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleMultiSubmit();
      return;
    }

    isSubmittingRef.current = true;
    setMultiSaving(true);

    try {
      if (!(await confirmMixedOwner(multiEntries.map((e) => e.slotId)))) return;
      if (!confirm(`Submit ${multiEntries.length} barang masuk sekaligus?`)) return;

      const results: typeof multiResult = [];

      for (const entry of multiEntries) {
        const slot = allSlots.find((s) => s.id === entry.slotId);
        if (!slot) {
          results.push({
            serialNo: entry.serialNo,
            address: entry.slotAddress,
            qty: parseInt(entry.qty),
            success: false,
            message: 'Slot tidak ditemukan',
          });
          continue;
        }

        const { data, error } = await rpc('process_inbound', {
          p_serial_no: entry.serialNo,
          p_slot_id: slot.id,
          p_address: slot.address,
          p_product_id: prodId || null,
          p_category_id: catId,
          p_product_name: prodName,
          p_qty: parseInt(entry.qty),
          p_unit: unit,
          p_exp_date: expDate,
          p_batch_no: batchNo || null,
          p_notes: notes || null,
          p_warehouse: warehouseCode,
          p_chamber_id: activeChamber!.id,
          p_created_by: (session?.user as any)?.id || null,
          p_status: prodStatus,
          p_owner_id: ownerId || null,
          p_sku: prodCode || null,
        });

        const rpcResult = data as {
          success: boolean;
          message?: string;
          serial_no?: string;
        };
        const finalSerial = rpcResult?.serial_no || entry.serialNo;

        results.push({
          serialNo: finalSerial,
          address: slot.address,
          qty: parseInt(entry.qty),
          success: !error && rpcResult?.success,
          message: error?.message || rpcResult?.message,
        });
      }

      setMultiResult(results);
      setShowMultiResult(true);
      await loadSlots();
      await loadHistory();
    } catch (err: any) {
      console.error('Error saat multi submit barang masuk:', err);
      alert('Terjadi kesalahan sistem: ' + (err?.message || err));
    } finally {
      isSubmittingRef.current = false;
      setMultiSaving(false);
    }
  }

  // ── EXCEL MODE: baca & cocokkan file ──
  async function handleExcelFile(file: File) {
    if (!isSuperadmin) {
      alert('Import Excel hanya dapat digunakan oleh Superadmin');
      return;
    }
    if (!activeChamber) {
      alert('Pilih chamber terlebih dahulu');
      return;
    }
    setExcelParsing(true);
    setShowExcelResult(false);
    setExcelResult([]);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
        defval: '',
      });

      if (rawRows.length === 0) {
        alert('File kosong atau format tidak terbaca');
        setExcelParsing(false);
        return;
      }

      const bySku = new Map(
        products.filter((p) => p.sku).map((p) => [p.sku!.trim().toLowerCase(), p]),
      );
      const byNormName = new Map(products.map((p) => [normalizeProdName(p.name), p]));

      const rows: ExcelImportRow[] = rawRows.map((raw, idx) => {
        const skuRaw = String(getExcelVal(raw, ['sku', 'kode', 'kode sku']) ?? '').trim();
        const addressRaw = String(
          getExcelVal(raw, ['address', 'alamat', 'slot', 'alamat slot']) ?? '',
        ).trim();
        const productNameRaw = String(
          getExcelVal(raw, ['product_name', 'produk', 'nama produk', 'nama_produk']) ?? '',
        ).trim();
        const unitRaw = String(getExcelVal(raw, ['unit', 'satuan']) ?? '').trim();
        const qtyRaw = getExcelVal(raw, ['qty_actual', 'qty', 'quantity', 'jumlah']);
        const notesRaw = String(
          getExcelVal(raw, ['notes', 'catatan', 'keterangan', 'no. ref']) ?? '',
        ).trim();
        const expDateVal = getExcelVal(raw, [
          'exp_date',
          'expired',
          'expired_date',
          'tanggal expired',
          'exp',
        ]);
        const batchNoRaw = String(
          getExcelVal(raw, ['batch_no', 'no_batch', 'batch', 'no batch']) ?? '',
        ).trim();
        const statusValRaw = String(getExcelVal(raw, ['status']) ?? '')
          .trim()
          .toLowerCase();

        const expDateStr = excelCellToDateStr(expDateVal);

        let matchedProduct: Product | null = null;
        if (skuRaw) matchedProduct = bySku.get(skuRaw.toLowerCase()) || null;
        if (!matchedProduct && productNameRaw)
          matchedProduct = byNormName.get(normalizeProdName(productNameRaw)) || null;

        const matchedSlot = addressRaw
          ? allSlots.find((s) => s.address.trim().toLowerCase() === addressRaw.toLowerCase()) ||
            null
          : null;

        const errors: string[] = [];
        if (!addressRaw) errors.push('Alamat kosong');
        else if (!matchedSlot) errors.push('Alamat/slot tidak ditemukan di chamber ini');
        if (!matchedProduct) errors.push('Produk tidak ditemukan di master (cek SKU/nama)');

        const qtyNum = Number(qtyRaw);
        if (qtyRaw == null || qtyRaw === '' || isNaN(qtyNum) || qtyNum <= 0)
          errors.push('Qty tidak valid');

        const expTime = expDateStr ? new Date(expDateStr).getTime() : NaN;
        if (!expDateStr || isNaN(expTime) || new Date(expDateStr).getFullYear() < 1900)
          errors.push('Tanggal expired tidak valid');

        const status: 'release' | 'hold' | 'damage' =
          statusValRaw === 'hold' || statusValRaw === 'damage' ? statusValRaw : 'release';

        return {
          id: crypto.randomUUID(),
          rowNum: idx + 2,
          skuRaw,
          addressRaw,
          productNameRaw,
          unit: unitRaw || matchedProduct?.default_unit || 'Karton',
          qty: qtyRaw != null && qtyRaw !== '' ? String(qtyRaw) : '',
          notes: notesRaw,
          expDate: expDateStr,
          batchNo: batchNoRaw,
          status,
          matchedProduct,
          matchedSlot,
          serialNo: genSerial(),
          errors,
        };
      });

      setExcelRows(rows);
      setExcelFileName(file.name);
    } catch (err) {
      console.error('Gagal parse excel:', err);
      alert('Gagal membaca file Excel. Pastikan format sesuai template.');
    } finally {
      setExcelParsing(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  }

  function removeExcelRow(id: string) {
    setExcelRows((prev) => prev.filter((r) => r.id !== id));
  }

  function resetExcelMode() {
    setExcelRows([]);
    setExcelFileName('');
    setShowExcelResult(false);
    setExcelResult([]);
  }

  function downloadExcelTemplate() {
    const wsData = [
      [
        'sku',
        'address',
        'product_name',
        'unit',
        'qty_actual',
        'notes',
        'exp_date',
        'batch_no',
        'status',
      ],
      [
        'SNHT050',
        'BKS.C2.D2.B6',
        'Salam Naget Hati 500 gr',
        'Karton',
        20,
        'Contoh catatan / No. Ref',
        '2027-07-27',
        '',
        'release',
      ],
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const guideData = [
      ['Kolom', 'Wajib', 'Isi contoh / aturan'],
      ['sku', 'Salah satu', 'SNHT050; gunakan SKU yang ada di master produk'],
      ['address', 'Ya', 'BKS.C2.D2.B6; alamat slot harus ada di chamber aktif'],
      [
        'product_name',
        'Salah satu',
        'Nama produk yang ada di master; boleh dipakai jika SKU kosong',
      ],
      ['unit', 'Tidak', 'Karton; jika kosong akan memakai satuan default produk'],
      ['qty_actual', 'Ya', '20; harus berupa angka lebih dari 0'],
      ['notes', 'Tidak', 'Catatan atau nomor referensi'],
      ['exp_date', 'Ya', '2027-07-27; gunakan format tanggal yang valid'],
      ['batch_no', 'Tidak', 'Nomor batch produk'],
      ['status', 'Tidak', 'release, hold, atau damage; default: release'],
    ];
    const guideWs = XLSX.utils.aoa_to_sheet(guideData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Format Upload');
    XLSX.utils.book_append_sheet(wb, guideWs, 'Petunjuk');
    XLSX.writeFile(wb, 'contoh_format_import_barang_masuk.xlsx');
  }

  // ── EXCEL MODE: submit baris yang valid ──
  async function handleExcelSubmit() {
    if (isSubmittingRef.current) return;
    if (!isSuperadmin) {
      alert('Import Excel hanya dapat digunakan oleh Superadmin');
      return;
    }
    if (!activeChamber) {
      alert('Pilih chamber terlebih dahulu');
      return;
    }
    const validRows = excelRows.filter((r) => r.errors.length === 0);
    if (validRows.length === 0) {
      alert('Tidak ada baris valid untuk diimport');
      return;
    }
    if (!ownerId) {
      alert('Pilih Pemilik Barang terlebih dahulu');
      return;
    }
    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleExcelSubmit();
      return;
    }
    const ownerLabel = owners.find((o) => o.id === ownerId)?.code ?? '?';
    if (
      !confirm(
        `Import ${validRows.length} baris barang masuk dari file "${excelFileName}" sebagai milik ${ownerLabel}?`,
      )
    )
      return;

    isSubmittingRef.current = true;
    setExcelImporting(true);

    try {
      const results: typeof excelResult = [];

      for (const row of validRows) {
        const slot = row.matchedSlot!;
        const product = row.matchedProduct!;
        const catName = categories.find((c) => c.id === product.category_id)?.name || '';

        const { data, error } = await rpc('process_inbound', {
          p_serial_no: row.serialNo,
          p_slot_id: slot.id,
          p_address: slot.address,
          p_product_id: product.id,
          p_category_id: product.category_id,
          p_product_name: product.name,
          p_qty: parseInt(row.qty),
          p_unit: row.unit,
          p_exp_date: row.expDate,
          p_batch_no: row.batchNo || null,
          p_notes: row.notes || null,
          p_warehouse: warehouseCode,
          p_chamber_id: activeChamber.id,
          p_created_by: (session?.user as any)?.id || null,
          p_status: row.status,
          p_owner_id: ownerId || null,
          p_sku: product.sku || null,
        });

        const rpcResult = data as {
          success: boolean;
          message?: string;
          serial_no?: string;
        };
        const finalSerial = rpcResult?.serial_no || row.serialNo;

        results.push({
          serialNo: finalSerial,
          address: slot.address,
          produk: product.name,
          kategori: catName,
          qty: parseInt(row.qty),
          unit: row.unit,
          expDate: row.expDate,
          status: row.status,
          batchNo: row.batchNo,
          success: !error && rpcResult?.success,
          message: error?.message || rpcResult?.message,
        });
      }

      setExcelResult(results);
      setShowExcelResult(true);
      setExcelRows([]);
      await loadSlots();
      await loadHistory();
    } catch (err: any) {
      console.error('Error saat import excel barang masuk:', err);
      alert('Terjadi kesalahan sistem: ' + (err?.message || err));
    } finally {
      isSubmittingRef.current = false;
      setExcelImporting(false);
    }
  }

  function printAllExcelLabels() {
    const userName = session?.user?.name || session?.user?.email || '-';
    printMultipleLabels(
      excelResult
        .filter((r) => r.success)
        .map((r) => ({
          serialNo: r.serialNo,
          gudang: chamberLabel,
          produk: r.produk,
          qty: r.qty,
          satuan: r.unit,
          exp: r.expDate,
          status: r.status,
          alamat: r.address,
          batch: r.batchNo,
          kategori: r.kategori,
          pemilik: ownerCode,
          created_by: userName,
          printed_by: userName,
        })),
    );
  }

  function printSingleExcelLabel(r: (typeof excelResult)[0]) {
    const userName = session?.user?.name || session?.user?.email || '-';
    try {
      printLabel({
        serialNo: r.serialNo,
        gudang: chamberLabel,
        produk: r.produk,
        qty: r.qty,
        satuan: r.unit,
        exp: r.expDate,
        status: r.status,
        alamat: r.address,
        batch: r.batchNo,
        kategori: r.kategori,
        pemilik: ownerCode,
        created_by: userName,
        printed_by: userName,
      });
    } catch (err) {
      console.warn('Print gagal:', err);
    }
  }

  function printAllLabels() {
    const catName = categories.find((c) => c.id === catId)?.name || '';
    const userName = session?.user?.name || session?.user?.email || '-';
    printMultipleLabels(
      multiResult
        .filter((r) => r.success)
        .map((r) => ({
          serialNo: r.serialNo,
          gudang: chamberLabel,
          produk: prodName,
          qty: r.qty,
          satuan: unit,
          exp: expDate,
          status: prodStatus,
          alamat: r.address,
          batch: batchNo,
          kategori: catName,
          pemilik: ownerCode,
          isPreOrdered,
          created_by: userName,
          printed_by: userName,
        })),
    );
  }

  function printSingleLabel(r: (typeof multiResult)[0]) {
    const catName = categories.find((c) => c.id === catId)?.name || '';
    const userName = session?.user?.name || session?.user?.email || '-';
    try {
      printLabel({
        serialNo: r.serialNo,
        gudang: chamberLabel,
        produk: prodName,
        qty: r.qty,
        satuan: unit,
        exp: expDate,
        status: prodStatus,
        alamat: r.address,
        batch: batchNo,
        kategori: catName,
        pemilik: ownerCode,
        isPreOrdered,
        created_by: userName,
        printed_by: userName,
      });
    } catch (err) {
      console.warn('Print gagal:', err);
    }
  }

  function resetMultiMode() {
    setMultiEntries([]);
    setMultiSlotKey('');
    setMultiQty('');
    setShowMultiResult(false);
    setMultiResult([]);
    resetProductFields();
  }

  function resetProductFields() {
    setCatId('');
    setProdId('');
    setProdName('');
    setProdCode('');
    setSku('');
    setQty('');
    setExpDate('');
    setBatchNo('');
    setNotes('');
    setSlotKey('');
    setScanBanner(null);
    setDynFilter({});
    setProdStatus('release');
    setIsPreOrdered(false);
  }

  function resetForm() {
    resetProductFields();
    setMultiEntries([]);
    setMultiSlotKey('');
    setMultiQty('');
  }

  const filteredHistory = history.filter(
    (h) =>
      !histSearch ||
      (h.product_name || '').toLowerCase().includes(histSearch.toLowerCase()) ||
      (h.serial_no || '').toLowerCase().includes(histSearch.toLowerCase()),
  );

  if (!activeChamber) return <LoadingState fullScreen />;

  const productSpecProps: ProductSpecFormProps = {
    chamberLabel,
    categories,
    products,
    catId,
    onCatChange,
    prodId,
    onProdSelect,
    prodName,
    setProdName,
    unit,
    setUnit,
    prodCode,
    setProdCode,
    expDate,
    setExpDate,
    batchNo,
    setBatchNo,
    notes,
    setNotes,
    prodStatus,
    setProdStatus,
    owners,
    ownerId,
    setOwnerId,
    isPreOrdered,
    setIsPreOrdered,
    scanBanner,
    onScanBannerClose,
  };

  return (
    <div>
      {/* ─── Header ──────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Barang Masuk{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              / Inbound
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>
        {!isOperator && (
          <div className="flex gap-2 flex-wrap">
            <button
              onClick={() => setScannerOpen(true)}
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-semibold transition-all"
              style={{
                border: '1px solid var(--accent)',
                color: 'var(--dim)',
              }}
            >
              <ScanLine size={15} />
              Scan
            </button>
          </div>
        )}
      </div>

      {/* ─── Mode Toggle ─────────────────────────────────────────────────────── */}
      {!isOperator && (
        <div
          className="mb-4 inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 shadow-sm"
          role="group"
          aria-label="Mode Input Data"
        >
          <button
            type="button"
            onClick={() => setInputMode('single')}
            aria-pressed={inputMode === 'single'}
            title="Untuk Input Satu Produk Ke hanya Satu Alamat"
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
              inputMode === 'single'
                ? 'bg-[var(--accent)] text-[color:var(--on-accent)] shadow-sm'
                : 'text-[var(--text)] hover:bg-white/5 hover:text-[var(--text)]'
            }`}
          >
            <Package size={14} /> Single
          </button>

          <button
            type="button"
            onClick={() => setInputMode('multi')}
            aria-pressed={inputMode === 'multi'}
            title="Untuk Input Satu Produk Ke Banyak Alamat"
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
              inputMode === 'multi'
                ? 'bg-[var(--accent)] text-[color:var(--on-accent)] shadow-sm'
                : 'text-[var(--text)] hover:bg-white/5 hover:text-[var(--text)]'
            }`}
          >
            <Layers size={14} /> Multi
          </button>

          {isSuperadmin && (
            <button
              type="button"
              onClick={() => setInputMode('excel')}
              aria-pressed={inputMode === 'excel'}
              title="Untuk Input Banyak Produk & Alamat Sekaligus dari File Excel (Khusus Superadmin)"
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
                inputMode === 'excel'
                  ? 'bg-[var(--accent)] text-[color:var(--on-accent)] shadow-sm'
                  : 'text-[var(--text)] hover:bg-white/5 hover:text-[var(--text)]'
              }`}
            >
              <FileSpreadsheet size={14} /> Import
            </button>
          )}
        </div>
      )}

      {/* ─── SINGLE MODE ─────────────────────────────────────────────────────── */}
      {!isOperator && inputMode === 'single' && (
        <form onSubmit={handleSubmit}>
          <div className="mb-4 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
            <div className="border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-[var(--text2)]">
              Form Registrasi Barang
            </div>

            <div className="space-y-4 p-4">
              <ProductSpecForm {...productSpecProps} />

              {/* Qty & Satuan */}
              <div className="border-t border-[var(--border)] pt-3">
                <FormField label="Quantity *">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={qty}
                      onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ''))}
                      required
                      placeholder="0"
                      className="form-input w-30 text-xs"
                    />
                    <span className="text-xs font-semibold text-[var(--dim)]">{unit}</span>
                  </div>
                </FormField>
              </div>

              {/* Filter Lokasi */}
              <div className="border-t border-[var(--border)] pt-3">
                <div className="mb-2 text-xs font-bold uppercase tracking-widest text-[color:var(--accent)]">
                  Alamat Barang
                </div>

                <SlotFilter
                  showSlotsForMulti={false}
                  addressFields={addressFields}
                  dynFilter={dynFilter}
                  onFilterChange={handleFilterChange}
                  onResetFilter={handleResetFilter}
                  displaySlots={displaySlots}
                  slotKey={slotKey}
                  onSlotChange={setSlotKey}
                  slotLabel={slotLabel}
                />

                {/* Info Slot Terisi */}
                {selectedSlotInfo && selectedSlotInfo.item_count > 0 && (
                  <div className="mt-2.5 rounded border border-[var(--accent)]/20 bg-[var(--accent)]/10 p-2 text-[11px] text-[color:var(--accent)] flex items-start gap-2">
                    <Info size={13} className="shrink-0 mt-0.5" />
                    <span>
                      Slot <strong className="font-sans">{selectedSlotInfo.address}</strong> sudah
                      berisi <strong>{selectedSlotInfo.item_count} produk</strong> (total{' '}
                      <strong>{selectedSlotInfo.total_qty} qty</strong>). Produk baru akan
                      ditambahkan ke slot ini.
                    </span>
                  </div>
                )}
              </div>

              {/* Tombol Aksi */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md px-4 py-2 text-sm font-bold inline-flex items-center gap-2 transition-all disabled:opacity-60"
                  style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                >
                  <Printer size={15} />
                  {saving ? 'Menyimpan...' : 'Simpan & Cetak Label'}
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-md border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--dim)] transition-colors hover:bg-white/5 inline-flex items-center gap-2"
                >
                  <RotateCcw size={14} />
                  Reset
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* ─── MULTI MODE ──────────────────────────────────────────────────────── */}
      {!isOperator && inputMode === 'multi' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
            <div className="border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-[var(--text2)]">
              Form Registrasi Barang
            </div>
            <div className="p-4 space-y-4">
              <ProductSpecForm {...productSpecProps} />
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
            <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-[var(--text2)]">
              <MapPin size={13} /> Pilih Slot &amp; Qty
            </div>
            <div className="p-4">
              <SlotFilter
                showSlotsForMulti={true}
                addressFields={addressFields}
                dynFilter={dynFilter}
                onFilterChange={handleFilterChange}
                onResetFilter={handleResetFilter}
                availableSlotsForMulti={availableSlotsForMulti}
                multiSlotKey={multiSlotKey}
                onMultiSlotChange={setMultiSlotKey}
                multiQty={multiQty}
                onMultiQtyChange={setMultiQty}
                onAddEntry={addMultiEntry}
                slotLabel={slotLabel}
              />
            </div>
          </div>

          {/* Table Multi Entry Staging */}
          {multiEntries.length > 0 && !showMultiResult && (
            <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
              <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5">
                <span className="text-xs font-bold uppercase tracking-widest text-[var(--accent2)]">
                  Daftar Slot Input ({multiEntries.length} slot · Total{' '}
                  {multiEntries.reduce((s, e) => s + (parseInt(e.qty) || 0), 0)} {unit})
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b-2 border-[var(--border)] bg-[var(--header)] text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                      <th className="px-3 py-2 text-center">No</th>
                      <th className="px-3 py-2 text-left">Serial No (pre-generate)</th>
                      <th className="px-3 py-2 text-left">Alamat Slot</th>
                      <th className="px-3 py-2 text-left">Qty</th>
                      <th className="px-3 py-2 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]/40">
                    {multiEntries.map((entry, idx) => (
                      <tr key={entry.id} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 text-center font-mono text-[var(--dim)]">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] text-[var(--accent2)]">
                              {entry.serialNo}
                            </span>
                            <button
                              type="button"
                              onClick={() => regenerateSerial(entry.id)}
                              title="Generate ulang serial"
                              className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[11px] text-[var(--dim)] hover:bg-white/5"
                            >
                              ↻
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <span className="rounded bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-xs text-[color:var(--accent)]">
                            {entry.slotAddress}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={entry.qty}
                              onChange={(e) =>
                                updateMultiEntryQty(entry.id, e.target.value.replace(/[^0-9]/g, ''))
                              }
                              className="form-input w-20 text-center py-0.5 text-xs"
                            />
                            <span className="text-[11px] text-[var(--dim)]">{unit}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => removeMultiEntry(entry.id)}
                            className="rounded border border-red-500/30 px-2 py-1 text-red-400 transition-colors hover:bg-red-500/10 inline-flex items-center justify-center"
                            aria-label="Hapus entri"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-emerald-500/20 bg-emerald-500/5 text-xs font-bold">
                      <td
                        colSpan={3}
                        className="px-3 py-2 text-right text-[11px] uppercase text-[var(--dim)]"
                      >
                        TOTAL
                      </td>
                      <td className="px-3 py-2 font-mono text-[var(--accent2)]">
                        {multiEntries.reduce((s, e) => s + (parseInt(e.qty) || 0), 0)} {unit}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex items-center gap-2 border-t border-[var(--border)] p-4">
                <button
                  type="button"
                  onClick={handleMultiSubmit}
                  disabled={multiSaving}
                  className="rounded-md px-4 py-2 text-sm font-bold inline-flex items-center gap-2 transition-all disabled:opacity-60"
                  style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                >
                  <Check size={15} />
                  {multiSaving
                    ? `Memproses ${multiEntries.length} slot...`
                    : `Simpan ${multiEntries.length} Slot Sekaligus`}
                </button>
                <button
                  type="button"
                  onClick={resetMultiMode}
                  className="rounded-md border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--dim)] hover:bg-white/5 inline-flex items-center gap-2 transition-colors"
                >
                  <RotateCcw size={14} />
                  Reset Semua
                </button>
              </div>
            </div>
          )}

          {/* Multi Result Table */}
          {showMultiResult && multiResult.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#34d399]">
                  <CheckCircle2 size={15} /> Hasil Input Multi Slot
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={printAllLabels}
                    className="rounded-md px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    style={{
                      border: '1px solid rgb(var(--accent-rgb) / .4)',
                      background: 'rgb(var(--accent-rgb) / .12)',
                      color: 'var(--accent)',
                    }}
                  >
                    <Printer size={13} /> Cetak Semua Label (
                    {multiResult.filter((r) => r.success).length})
                  </button>
                  <button
                    type="button"
                    onClick={resetMultiMode}
                    className="rounded-md px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors hover:bg-white/5"
                    style={{
                      border: '1px solid var(--border)',
                      color: 'var(--dim)',
                    }}
                  >
                    <Plus size={13} /> Input Multi Slot Baru
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-b border-[var(--border)] px-4 py-3 text-[11px] font-bold font-mono">
                <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[var(--accent2)]">
                  {multiResult.filter((r) => r.success).length} Berhasil
                </span>
                {multiResult.filter((r) => !r.success).length > 0 && (
                  <span className="rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-red-400">
                    {multiResult.filter((r) => !r.success).length} Gagal
                  </span>
                )}
                <span className="rounded border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-2 py-1 text-[color:var(--accent)]">
                  Total: {multiResult.filter((r) => r.success).reduce((s, r) => s + r.qty, 0)}{' '}
                  {unit}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b-2 border-[var(--border)] bg-[var(--header)] text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                      <th className="px-3 py-2 text-center">No</th>
                      <th className="px-3 py-2 text-left">Serial No</th>
                      <th className="px-3 py-2 text-left">Alamat</th>
                      <th className="px-3 py-2 text-left">Qty</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-3 py-2 text-center">Label</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]/40">
                    {multiResult.map((r, idx) => (
                      <tr key={r.serialNo} className="hover:bg-white/[0.02]">
                        <td className="px-3 py-2 text-center font-mono text-[var(--dim)]">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--accent2)]">
                          {r.serialNo}
                        </td>
                        <td className="px-3 py-2">
                          <span className="rounded bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[11px] text-[color:var(--accent)]">
                            {r.address}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono">
                          {r.qty} {unit}
                        </td>
                        <td className="px-3 py-2">
                          {r.success ? (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
                              <Check size={11} /> Berhasil
                            </span>
                          ) : (
                            <span
                              className="rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-bold text-red-400 inline-flex items-center gap-1 whitespace-nowrap"
                              title={r.message}
                            >
                              <X size={11} /> Gagal
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {r.success && (
                            <button
                              type="button"
                              onClick={() => printSingleLabel(r)}
                              className="rounded-md px-2 py-1 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                              style={{
                                border: '1px solid rgb(var(--accent-rgb) / .35)',
                                background: 'rgb(var(--accent-rgb) / .1)',
                                color: 'var(--accent)',
                              }}
                            >
                              <Printer size={12} /> Cetak
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Empty State */}
          {multiEntries.length === 0 && !showMultiResult && (
            <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--panel)] p-8 text-center text-sm text-[var(--dim)]">
              Isi spesifikasi produk di atas, lalu pilih slot dan qty untuk ditambahkan ke daftar.
              <span className="mt-1 block text-[11px]">
                Bisa tambah banyak slot sekaligus sebelum submit.
              </span>
            </div>
          )}
        </div>
      )}

      {/* ─── EXCEL IMPORT MODE (khusus superadmin) ──────────────────────────── */}
      {!isOperator && isSuperadmin && inputMode === 'excel' && (
        <div className="mb-4 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5">
            <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[var(--text2)]">
              <FileSpreadsheet size={15} /> Import Barang Masuk dari Excel
            </span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-[var(--text2)]">
                Pemilik Barang
                <select
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                  className="form-input cursor-pointer text-xs"
                >
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} — {o.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={downloadExcelTemplate}
                className="rounded-md px-2.5 py-1 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors"
                style={{
                  border: '1px solid rgb(var(--accent-rgb) / .4)',
                  background: 'rgb(var(--accent-rgb) / .1)',
                  color: 'var(--accent)',
                }}
              >
                <Download size={12} /> Unduh Template
              </button>
            </div>
          </div>

          <div className="p-4">
            {!showExcelResult && (
              <>
                {/* Petunjuk Format File */}
                <div className="mb-3 rounded-lg border border-[var(--border)] p-4 text-xs text-[var(--dim)]">
                  <div className="mb-2 font-bold text-[color:var(--accent)]">
                    Format file yang perlu diupload
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-[11px]">
                          <th className="py-1.5 pr-4 font-semibold">Kolom</th>
                          <th className="py-1.5 pr-4 font-semibold">Wajib</th>
                          <th className="py-1.5 font-semibold">Contoh / aturan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]/40">
                        {[
                          [
                            'sku atau product_name',
                            'Salah satu',
                            'SKU/nama harus ada di master produk',
                          ],
                          ['address', 'Ya', `Alamat slot di ${chamberLabel}`],
                          ['qty_actual', 'Ya', 'Angka lebih dari 0'],
                          ['exp_date', 'Ya', 'Tanggal valid, contoh 2027-07-27'],
                          [
                            'unit, notes, batch_no, status',
                            'Tidak',
                            'Status: release, hold, atau damage',
                          ],
                        ].map(([column, required, example]) => (
                          <tr key={column}>
                            <td className="py-1.5 pr-4 font-mono text-[11px] whitespace-nowrap">
                              {column}
                            </td>
                            <td className="py-1.5 pr-4 whitespace-nowrap">{required}</td>
                            <td className="py-1.5">{example}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-3 text-[11px]">
                    Unduh file contoh untuk mendapatkan header kolom dan sheet petunjuk yang siap
                    diisi.
                  </div>
                </div>

                {/* Action Pick File */}
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => excelInputRef.current?.click()}
                    disabled={excelParsing}
                    className="rounded-md border border-[var(--accent)] bg-[var(--panel)] px-3 py-2 text-sm font-semibold text-[var(--dim)] transition-colors hover:bg-white/5 disabled:opacity-60 inline-flex items-center gap-2"
                  >
                    <Upload size={15} />
                    {excelParsing ? 'Membaca file...' : 'Pilih File Excel'}
                  </button>
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleExcelFile(file);
                    }}
                  />
                  {excelFileName && (
                    <span className="font-mono text-xs text-[var(--dim)]">
                      {excelFileName} · {excelRows.length} baris
                    </span>
                  )}
                  {excelRows.length > 0 && (
                    <button
                      type="button"
                      onClick={resetExcelMode}
                      className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-semibold text-[var(--dim)] hover:bg-white/5 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <X size={13} />
                      Batal
                    </button>
                  )}
                </div>

                {/* Preview Import Rows */}
                {excelRows.length > 0 && (
                  <>
                    <div className="mb-2 text-xs text-[var(--dim)]">
                      Total {excelRows.length} baris ·{' '}
                      <span className="text-[var(--accent2)] font-semibold">
                        {excelRows.filter((r) => r.errors.length === 0).length} valid
                      </span>{' '}
                      ·{' '}
                      <span className="text-red-400 font-semibold">
                        {excelRows.filter((r) => r.errors.length > 0).length} bermasalah
                      </span>
                    </div>

                    <div className="mb-3 overflow-hidden rounded-lg border border-[var(--border)]">
                      <div className="max-h-105 overflow-y-auto overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b-2 border-[var(--border)] bg-[var(--header)] text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                              {[
                                '#',
                                'SKU',
                                'Produk',
                                'Alamat',
                                'Qty',
                                'Satuan',
                                'Exp',
                                'Batch',
                                'Status',
                                'Catatan',
                                'Keterangan',
                                '',
                              ].map((h) => (
                                <th key={h} className="px-3 py-2 text-left whitespace-nowrap">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border)]/40">
                            {excelRows.map((r) => (
                              <tr
                                key={r.id}
                                className={
                                  r.errors.length > 0 ? 'bg-red-500/5' : 'hover:bg-white/[0.02]'
                                }
                              >
                                <td className="px-3 py-2 text-center font-mono text-[var(--dim)]">
                                  {r.rowNum}
                                </td>
                                <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">
                                  {r.skuRaw || '—'}
                                </td>
                                <td
                                  className="max-w-45 truncate px-3 py-2 whitespace-nowrap"
                                  title={r.matchedProduct?.name || r.productNameRaw}
                                >
                                  {r.matchedProduct ? (
                                    r.matchedProduct.name
                                  ) : (
                                    <span className="text-red-400">
                                      {r.productNameRaw || '—'} (tidak ditemukan)
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`rounded font-mono text-[11px] px-2 py-0.5 ${
                                      r.matchedSlot
                                        ? 'bg-[var(--accent)]/10 text-[color:var(--accent)]'
                                        : 'bg-red-500/10 text-red-400'
                                    }`}
                                  >
                                    {r.addressRaw || '—'}
                                  </span>
                                </td>
                                <td className="px-3 py-2 font-mono">{r.qty || '—'}</td>
                                <td className="px-3 py-2 whitespace-nowrap">{r.unit}</td>
                                <td className="px-3 py-2 font-mono whitespace-nowrap">
                                  {r.expDate
                                    ? format(new Date(r.expDate), 'dd/MM/yy HH:mm', { locale: id })
                                    : '—'}
                                </td>
                                <td className="px-3 py-2 font-mono whitespace-nowrap">
                                  {r.batchNo || '—'}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">{r.status}</td>
                                <td className="max-w-40 truncate px-3 py-2" title={r.notes}>
                                  {r.notes || '—'}
                                </td>
                                <td className="px-3 py-2">
                                  {r.errors.length === 0 ? (
                                    <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
                                      <Check size={11} /> Siap
                                    </span>
                                  ) : (
                                    <span
                                      className="rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-bold text-red-400 inline-flex items-center gap-1 whitespace-nowrap"
                                      title={r.errors.join('; ')}
                                    >
                                      <X size={11} /> {r.errors.join('; ')}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => removeExcelRow(r.id)}
                                    className="rounded-md border border-[var(--border)] p-1 text-[var(--dim)] transition-colors hover:bg-red-500/10 hover:text-red-400"
                                    aria-label="Hapus baris"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={
                        excelImporting ||
                        excelRows.filter((r) => r.errors.length === 0).length === 0
                      }
                      onClick={handleExcelSubmit}
                      className="w-full rounded-md py-2.5 text-sm font-bold tracking-wide transition-all disabled:opacity-60"
                      style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                    >
                      {excelImporting ? (
                        'Memproses import...'
                      ) : (
                        <span className="inline-flex items-center justify-center gap-2">
                          <Check size={15} /> Import{' '}
                          {excelRows.filter((r) => r.errors.length === 0).length} Baris Valid
                        </span>
                      )}
                    </button>
                  </>
                )}

                {excelRows.length === 0 && (
                  <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--panel)] p-8 text-center text-sm text-[var(--dim)]">
                    Pilih file Excel (.xlsx/.xls/.csv) berisi daftar barang masuk sesuai format
                    template.
                    <span className="mt-1 block text-[11px]">
                      Belum punya format? Klik &quot;Download Format Contoh&quot; di atas.
                    </span>
                  </div>
                )}
              </>
            )}

            {/* Excel Result Output */}
            {showExcelResult && (
              <div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#34d399]">
                    <CheckCircle2 size={14} /> Hasil Import (
                    {excelResult.filter((r) => r.success).length}/{excelResult.length} berhasil)
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={printAllExcelLabels}
                      disabled={!excelResult.some((r) => r.success)}
                      className="rounded-md px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      style={{
                        border: '1px solid rgb(var(--accent-rgb) / .4)',
                        background: 'rgb(var(--accent-rgb) / .12)',
                        color: 'var(--accent)',
                      }}
                    >
                      <Printer size={13} /> Cetak Semua Label
                    </button>
                    <button
                      type="button"
                      onClick={resetExcelMode}
                      className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--dim)] hover:bg-white/5"
                    >
                      Import File Baru
                    </button>
                  </div>
                </div>

                <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b-2 border-[var(--border)] bg-[var(--header)] text-[11px] font-semibold uppercase tracking-wide text-[var(--dim)]">
                          {['#', 'Serial No', 'Produk', 'Alamat', 'Qty', 'Status', ''].map((h) => (
                            <th key={h} className="px-3 py-2 text-left whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]/40">
                        {excelResult.map((r, idx) => (
                          <tr key={r.serialNo} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2 text-center font-mono text-[var(--dim)]">
                              {idx + 1}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-[var(--accent2)]">
                              {r.serialNo}
                            </td>
                            <td className="max-w-45 truncate px-3 py-2" title={r.produk}>
                              {r.produk}
                            </td>
                            <td className="px-3 py-2">
                              <span className="rounded bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[11px] text-[color:var(--accent)]">
                                {r.address}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono">
                              {r.qty} {r.unit}
                            </td>
                            <td className="px-3 py-2">
                              {r.success ? (
                                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
                                  <Check size={11} /> Berhasil
                                </span>
                              ) : (
                                <span
                                  className="rounded border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[11px] font-bold text-red-400 inline-flex items-center gap-1 whitespace-nowrap"
                                  title={r.message}
                                >
                                  <X size={11} /> Gagal
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              {r.success && (
                                <button
                                  type="button"
                                  onClick={() => printSingleExcelLabel(r)}
                                  className="rounded-md px-2 py-1 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                                  style={{
                                    border: '1px solid rgb(var(--accent-rgb) / .35)',
                                    background: 'rgb(var(--accent-rgb) / .1)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  <Printer size={12} />
                                  Cetak
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Riwayat ─────────────────────────────────────────────────────────── */}
      <div
        className="rounded-lg overflow-hidden mt-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Riwayat Masuk
          </span>
          <input
            value={histSearch}
            onChange={(e) => setHistSearch(e.target.value)}
            placeholder="Cari produk / serial..."
            className="form-input text-xs py-1"
            style={{ width: '200px' }}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr
                style={{
                  background: 'var(--header)',
                  borderBottom: '2px solid var(--border)',
                }}
              >
                {['Serial No', 'Produk', 'Qty', 'Satuan', 'Exp', 'Alamat', 'Waktu', 'No. Ref'].map(
                  (h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--text2)' }}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center" style={{ color: 'var(--dim)' }}>
                    Tidak ada data
                  </td>
                </tr>
              ) : (
                filteredHistory.map((h) => (
                  <tr key={h.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                    <td
                      className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                      style={{ fontSize: '10px', color: 'var(--dim)' }}
                    >
                      {h.serial_no}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                      title={h.product_name ?? undefined}
                    >
                      {h.product_name}
                    </td>
                    <td className="px-3 py-2 font-sans text-[11px]">{h.qty}</td>
                    <td className="px-3 py-2 font-sans text-[11px]">{h.unit}</td>
                    <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                      {h.exp_date
                        ? format(new Date(h.exp_date), 'd MMM yyyy', {
                            locale: id,
                          })
                        : '—'}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px]"
                      style={{ color: 'var(--accent)' }}
                    >
                      {h.address}
                    </td>

                    <td
                      className="px-3 py-2 whitespace-nowrap font-sans text-[11px]"
                      style={{ color: 'var(--dim)' }}
                    >
                      {format(new Date(h.created_at), 'dd/MM/yy HH:mm', {
                        locale: id,
                      })}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px] truncate max-w-[250px]"
                      title={h.notes}
                    >
                      {h.notes || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="inbound"
        onProductFound={onScanResult}
      />

      {opnameGate.warning && opnameGate.session && (
        <OpnameInProgressDialog
          sessionCode={opnameGate.session.session_code}
          onCancel={opnameGate.cancelWarning}
          onProceedAnyway={() => {
            opnameGate.confirmProceed();
            pendingActionRef.current?.();
          }}
        />
      )}
    </div>
  );
}
