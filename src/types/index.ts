export type UserRole = 'superadmin' | 'admin' | 'supervisor' | 'operator';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  location_id: string | null; // ✅ fix typo: locatioon_id → location_id
  warehouse: string;
  created_at: string;
  font_family?: string | null;
  font_color?: string | null;
  map_colors?: Record<string, string> | null;
  glass_theme?: boolean | null;
  background?: { mode: string; color: string; image: string } | null;
}

export interface Location {
  id: string;
  code: string;
  name: string;
  address: string | null;
  created_at: string;
}

export interface Chamber {
  id: string;
  location_id: string;
  code: string;
  name: string | null;
  temp_range: string | null;
  address_format: string | null;
  location_prefix: string | null;
  layout_config: ChamberLayoutConfig | null;
  corridor_config: Array<[number | string, number | string]> | null;
  created_at: string;
  is_active: boolean;
  location?: Location;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface Product {
  id: string;
  category_id: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  default_unit: string;
  isi_per_carton: number | null;
  berat_per_carton: number | null;
  isi_berat_updated_by: string | null;
  isi_berat_updated_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  category?: Category;
}

// Satu langkah konversi satuan, mis. { from_unit: "Karton", to_unit: "Pack", factor: 12 }
// artinya 1 Karton = 12 Pack. product_id null = default global (fallback kalau
// produk tidak punya override sendiri).
export interface UnitConversion {
  id: string;
  product_id: string | null;
  from_unit: string;
  to_unit: string;
  factor: number;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Rack {
  id: string;
  rack_number: number;
  total_plongs: number;
  warehouse: string;
}

export interface PalletSlot {
  id: string;
  rack_id: string;
  rack_number: number;
  plong: number;
  level: number;
  sub: string;
  address: string;
  is_occupied: boolean;
  item_count: number;
  total_qty: number;
  chamber_id: string | null;
  serial_no?: string | null;
  zone?: string | null;
  product_name?: string | null;
  qty?: number | null;
  unit?: string | null;
  exp_date?: string | null;
  category_name?: string | null;
  category_color?: string | null;
}

export interface Inventory {
  id: string;
  serial_no: string;
  slot_id: string;
  address: string;
  product_id: string | null;
  category_id: string | null;
  product_name: string;
  sku?: string | null;
  qty: number;
  unit: string;
  isi_per_carton?: number | null;
  berat_per_carton?: number | null;
  exp_date: string | null;
  batch_no: string | null;
  notes: string | null;
  warehouse: string;
  chamber_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  category?: Category;
  product?: Product;
  slot?: PalletSlot;
  reserved_qty: number; // ← tambah
  product_status: ProductStatus; // ← tambah
  status_reason: string | null; // ← tambah
  status_changed_by: string | null; // ← tambah
  status_changed_at: string | null; // ← tambah
  owner_id: string;
  owner_code?: string | null;
  owner_name?: string | null;
  owner_color?: string | null;
}

export interface Owner {
  id: string;
  code: string;
  name: string;
  is_default: boolean; // bila diambil dengan ?location_id= : default untuk lokasi tsb
  is_global_default?: boolean; // hanya ada pada respons ?location_id=
  is_active: boolean;
  notes: string | null;
  color?: string | null; // #rrggbb; null = warna otomatis
  created_at: string;
  updated_at: string;
}

// Baris relasi pemilik <-> lokasi (GET /api/location-owners).
export interface LocationOwner {
  location_id: string;
  owner_id: string;
  is_default: boolean;
  owner_code: string;
  owner_name: string;
  owner_color?: string | null;
  owner_is_active: boolean;
  owner_is_global_default: boolean;
}

export type TransactionType = 'IN' | 'OUT' | 'MOVE' | 'ADJ';

export interface Transaction {
  id: string;
  type: TransactionType;
  owner_id?: string;
  owner_code?: string | null;
  serial_no: string | null;
  inventory_id: string | null;
  product_name: string | null;
  category_id: string | null;
  qty: number | null;
  unit: string | null;
  address_from: string | null;
  address_to: string | null;
  address: string | null;
  batch_no: string | null;
  exp_date: string | null;
  recipient: string | null;
  do_number: string | null;
  qty_before: number | null;
  qty_after: number | null;
  adj_type: string | null;
  reason: string | null;
  notes: string | null;
  warehouse: string;
  chamber_id: string | null;
  created_by: string | null;
  created_at: string;
  category?: Category;
  sku?: string | null;
}

export interface SlotMap {
  id: string;
  rack_id: string;
  rack_number: number;
  plong: number;
  level: number;
  sub: string;
  address: string;
  is_occupied: boolean;
  serial_no: string | null;
  product_name: string | null;
  qty: number | null;
  unit: string | null;
  exp_date: string | null;
  category_name: string | null;
  category_color: string | null;
  zone?: string | null;
}

export type OpnameMode = 'scan' | 'qty';
export type OpnameStatus = 'open' | 'closed';
export type OpnameItemStatus = 'pending' | 'match' | 'surplus' | 'shortage' | 'ghost';

export interface OpnameSession {
  id: string;
  session_code: string;
  mode: OpnameMode;
  status: OpnameStatus;
  notes: string | null;
  warehouse: string;
  chamber_id: string | null;
  created_by: string | null;
  closed_by: string | null;
  created_at: string;
  closed_at: string | null;

  item_total?: number;
  item_counted?: number;
  item_match?: number;
  accuracy_pct?: number | null;
  adj_pending?: number;
  adj_approved?: number;
  adj_rejected?: number;
  adj_skipped?: number;
  adj_total?: number;
}

export interface OpnameItem {
  id: string;
  session_id: string;
  inventory_id: string | null;
  serial_no: string | null;
  address: string | null;
  product_name: string | null;
  category_id: string | null;
  sku: string | null;
  unit: string | null;
  exp_date: string | null;
  qty_system: number;
  qty_actual: number | null;
  diff: number | null;
  status: OpnameItemStatus;
  notes: string | null;
  created_at: string;
  exp_date_actual: string | null;
  owner_id?: string | null;
  owner_code?: string | null;
  owner_name?: string | null;
}

export interface WarehouseTransferItem {
  id: string;
  transfer_id: string;
  inventory_id: string | null;
  new_inventory_id: string | null;
  product_id: string | null;
  category_id: string | null;
  serial_no: string | null;
  product_name: string | null;
  sku: string | null;
  qty_transfer: number;
  qty_received: number | null;
  unit: string | null;
  exp_date: string | null;
  batch_no: string | null;
  address_from: string | null;
  address_to: string | null;
  chamber_to_id: string | null;
  status: string;
  owner_id?: string | null;
  owner_code?: string | null;
  owner_name?: string | null;
}

// ── Data label per alokasi (baris palet) yang tercipta saat konfirmasi
// terima pindah gudang — dipakai frontend untuk cetak barcode langsung
// setelah konfirmasi, tanpa perlu request tambahan ke inventory. ──
export interface TransferReceivedLabel {
  serial_no: string;
  address: string;
  qty: number;
  chamber_to_id: string;
  product_name: string | null;
  sku: string | null;
  unit: string | null;
  exp_date: string | null;
  batch_no: string | null;
  category_id: string | null;
  status: string;
  owner_id?: string | null;
  owner_code?: string | null;
  owner_name?: string | null;
}

export interface WarehouseTransfer {
  id: string;
  transfer_code: string;
  token: string | null;
  from_location_id: string | null;
  to_location_id: string | null;
  from_chamber_id: string | null;
  status: string;
  notes: string | null;
  full_tol: boolean;
  created_by: string | null;
  confirmed_by: string | null;
  received_by: string | null;
  created_at: string;
  confirmed_at: string | null;
  received_at: string | null;
  token_expires_at: string | null;
  from_location?: { name: string; code: string } | null;
  to_location?: { name: string; code: string } | null;
  item_count?: number;
  total_qty?: number;
  items?: WarehouseTransferItem[];
  restricted?: boolean;
}

export interface ChamberLayoutConfig {
  type: 'legacy' | 'jombang' | 'bali' | 'bandung' | 'custom' | 'bekasi';
  levels?: number;
  subs?: string[];
  zones?: string[];
  sides?: string[];
  racks?: Array<{ id: number; plongs: number } | { id: string; rows: number }>;
  rack_plong_offsets?: Record<string, number>;
}

export type DOStatus = 'draft' | 'issued' | 'validated' | 'executed' | 'cancelled';
export type DOItemStatus = 'pending' | 'ok' | 'short' | 'excess' | 'missing';

export interface DeliveryOrder {
  id: string;
  do_number: string;
  status: DOStatus;
  recipient: string;
  pickup_date: string;
  notes: string | null;
  signature_name: string | null;
  chamber_id: string | null;
  warehouse: string | null;
  created_by: string | null;
  validated_by: string | null;
  executed_by: string | null;
  created_at: string;
  validated_at: string | null;
  executed_at: string | null;
  owner_id: string;
  owner_code?: string | null;
  owner_name?: string | null;
}

export interface DeliveryOrderItem {
  id: string;
  do_id: string;
  inventory_id: string | null;
  serial_no: string | null;
  product_name: string | null;
  category_id: string | null;
  sku: string | null;
  address: string | null;
  exp_date: string | null;
  qty_order: number;
  qty_actual: number | null;
  unit: string | null;
  notes: string | null;
  status: DOItemStatus;
  is_reserved: boolean;
  created_at: string;
  owner_id?: string | null;
  owner_code?: string | null;
  owner_name?: string | null;
}

export type ProductStatus = 'release' | 'hold' | 'damage';

// Tambahkan ke @/types/index.ts (atau types.ts)

export interface OpnameAdjustment {
  id: string;
  session_id: string;
  opname_item_id: string;
  inventory_id: string | null;

  serial_no: string | null;
  address: string | null;
  product_name: string | null;
  sku: string | null;
  category_id: string | null;
  unit: string | null;
  exp_date: string | null;
  chamber_id: string | null;
  warehouse: string | null;

  qty_system: number;
  qty_actual: number;
  diff: number; // generated column

  adjustment_type: 'update' | 'new';
  status: 'pending_approval' | 'approved' | 'rejected' | 'skipped';

  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
}

// ── MPS (Management Pre Schedule) ─────────────────────────────────────
export interface MpsRow {
  product_key: string;
  sku: string;
  product_name: string;
  category_id: string | null;
  category_name: string | null;
  category_color: string | null;
  unit: string | null;
  stock_qty: number;
  wip_qty: number;
  transfer_qty: number;
  avg_daily_sales: number;
  avg_daily_sales_rounded: number;
  final_stock: number;
  safe_life_days: number | null; // null = tidak ada tren keluar (belum bisa diestimasi)
  isi_per_carton: number | null;
  stock_qty_pcs: number | null;
  wip_qty_pcs: number | null;
  transfer_qty_pcs: number | null;
  final_stock_pcs: number | null;
}
