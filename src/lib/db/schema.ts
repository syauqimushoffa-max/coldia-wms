import {
  pgTable,
  uuid,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  date,
  jsonb,
  check,
  index,
  uniqueIndex,
  primaryKey,
  bigint,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  password: text('password').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const profiles = pgTable('profiles', {
  id: uuid('id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  fullName: text('full_name'),
  role: text('role').default('operator').notNull(),
  warehouse: text('warehouse').default('C3'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  locationId: uuid('location_id').references(() => locations.id, { onDelete: 'set null' }),
  status: text('status').default('active').notNull(),
  fontFamily: text('font_family'),
  // Preferensi warna font per akun (tersinkron lintas perangkat).
  fontColor: text('font_color'),
  // Preferensi warna peta gudang per akun (tersinkron lintas perangkat).
  mapColors: jsonb('map_colors'),
  // Preferensi tema kaca per akun (tersinkron lintas perangkat).
  glassTheme: boolean('glass_theme').default(false),
  // Preferensi warna/wallpaper latar per akun.
  background: jsonb('background'),
});

// Satu akun bisa mengakses banyak lokasi (many-to-many).
export const profileLocations = pgTable(
  'profile_locations',
  {
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.profileId, table.locationId] })],
);

export const locations = pgTable('locations', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Pemilik barang (perusahaan yang memiliki stok). is_default = pemilik default gudang;
// dipakai sebagai pemilik otomatis untuk stok lama dan baris tanpa pemilik.
export const owners = pgTable(
  'owners',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').default(false).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    notes: text('notes'),
    // Warna khusus (#rrggbb) untuk membedakan pemilik di Inventory; NULL = otomatis.
    color: text('color'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('owners_single_default_uidx')
      .on(t.isDefault)
      .where(sql`${t.isDefault}`),
  ],
);

// Pemilik barang yang boleh dipakai di tiap lokasi (relasi many-to-many).
// Satu lokasi punya paling banyak satu pemilik default (terpilih otomatis di form).
export const locationOwners = pgTable(
  'location_owners',
  {
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => owners.id, { onDelete: 'restrict' }),
    isDefault: boolean('is_default').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.locationId, t.ownerId] }),
    uniqueIndex('location_owners_single_default_uidx')
      .on(t.locationId)
      .where(sql`${t.isDefault}`),
  ],
);

export const chambers = pgTable('chambers', {
  id: uuid('id').defaultRandom().primaryKey(),
  locationId: uuid('location_id')
    .notNull()
    .references(() => locations.id),
  code: text('code').notNull(),
  name: text('name'),
  tempRange: text('temp_range'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  addressFormat: text('address_format'),
  locationPrefix: text('location_prefix'),
  layoutConfig: jsonb('layout_config'),
  corridorConfig: jsonb('corridor_config'),
  isActive: boolean('is_active').default(true).notNull(),
});

export const categories = pgTable('categories', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  color: text('color').default('#fb923c').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});

export const products = pgTable('products', {
  id: uuid('id').defaultRandom().primaryKey(),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  sku: text('sku'),
  barcode: text('barcode'),
  defaultUnit: text('default_unit').default('Karton').notNull(),
  // Isi & berat per carton — dasar untuk fitur konversi satuan (Karton -> Pack -> Pcs, dst).
  // Nullable karena data master belum lengkap; akan diisi bertahap lewat WMS.
  isiPerCarton: integer('isi_per_carton'),
  beratPerCarton: numeric('berat_per_carton', { precision: 10, scale: 3 }),
  // updated_by/updated_at khusus perubahan isi & berat, untuk audit trail terpisah
  // dari updated_at umum products (mengikuti pola mps_wip).
  isiBeratUpdatedBy: uuid('isi_berat_updated_by').references(() => users.id, {
    onDelete: 'set null',
  }),
  isiBeratUpdatedAt: timestamp('isi_berat_updated_at', { withTimezone: true }),
  // Aktif/nonaktif: produk nonaktif disembunyikan dari pilihan di form/scan
  // (inbound, pindah gudang, opname, scanner), tapi tetap ada di master &
  // laporan historis.
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

export const racks = pgTable('racks', {
  id: uuid('id').defaultRandom().primaryKey(),
  rackNumber: integer('rack_number').notNull(),
  totalPlongs: integer('total_plongs').notNull(),
  warehouse: text('warehouse').default('C3').notNull(),
});

// Override standar kapasitas palet per produk di dalam satu chamber.
// Produk tanpa baris = ikut standar chamber (chamberPalletStandards).
export const chamberProductPalletStandards = pgTable(
  'chamber_product_pallet_standards',
  {
    chamberId: uuid('chamber_id')
      .notNull()
      .references(() => chambers.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    unit: text('unit').notNull(),
    maxQty: integer('max_qty').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.chamberId, t.productId, t.unit] })],
);

// Standar kapasitas palet (per alamat) per chamber & satuan. Dipakai oleh
// Analisa konsolidasi alamat di halaman Inventory; baris yang tidak diisi =
// perlu fallback (50 untuk karton, 1 untuk satuan lain).
export const chamberPalletStandards = pgTable(
  'chamber_pallet_standards',
  {
    chamberId: uuid('chamber_id')
      .notNull()
      .references(() => chambers.id, { onDelete: 'cascade' }),
    unit: text('unit').notNull(),
    maxQty: integer('max_qty').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.chamberId, t.unit] })],
);

export const palletSlots = pgTable('pallet_slots', {
  id: uuid('id').defaultRandom().primaryKey(),
  rackId: uuid('rack_id').references(() => racks.id, { onDelete: 'set null' }),
  rackNumber: integer('rack_number').notNull(),
  plong: integer('plong').notNull(),
  level: integer('level').notNull(),
  sub: text('sub').notNull(),
  address: text('address').notNull(),
  isOccupied: boolean('is_occupied').default(false),
  itemCount: integer('item_count').default(0).notNull(),
  totalQty: integer('total_qty').default(0).notNull(),
  chamberId: uuid('chamber_id').references(() => chambers.id, { onDelete: 'cascade' }),
  // null = slot biasa (rak/FL/TRANSIT); 'corridor:<a>-<b>' = palet lantai
  // yang berdiri di koridor antara rak a & rak b. Lihat drizzle-manual/add_pallet_slots_zone.sql.
  zone: text('zone'),
  // Urutan fisik slot sebagai angka besar: (rack * 1e8) + (plong * 1e5) +
  // (level * 1e3) + subOrdinal. Dipakai ORDER BY / sort tampilan supaya
  // plong diselesaikan penuh dulu (A1, B1 … A2 …) sebelum plong berikutnya.
  addressSort: bigint('address_sort', { mode: 'number' }).default(0).notNull(),
});

export const inventory = pgTable('inventory', {
  id: uuid('id').defaultRandom().primaryKey(),
  serialNo: text('serial_no').notNull(),
  slotId: uuid('slot_id').references(() => palletSlots.id, { onDelete: 'set null' }),
  address: text('address').notNull(),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  productName: text('product_name').notNull(),
  qty: integer('qty').notNull(),
  unit: text('unit').notNull(),
  expDate: date('exp_date'),
  batchNo: text('batch_no'),
  notes: text('notes'),
  warehouse: text('warehouse').default('C3').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  chamberId: uuid('chamber_id').references(() => chambers.id, { onDelete: 'set null' }),
  reservedQty: integer('reserved_qty').default(0).notNull(),
  productStatus: text('product_status').notNull(),
  statusReason: text('status_reason'),
  statusChangedBy: uuid('status_changed_by').references(() => users.id, { onDelete: 'set null' }),
  statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
  // Diisi trigger sync_inventory_address_sort() dari pallet_slots.address_sort
  // (via slot_id). NULL bila tidak punya slot — dianggap paling akhir saat sort.
  addressSort: bigint('address_sort', { mode: 'number' }),
  // Diisi trigger set_default_owner() bila tidak dikirim (default = PBS).
  // NOT NULL di DB (lihat migrations/2026-10-31_owners.sql); tidak ditandai
  // notNull di sini supaya insert lama tetap valid secara tipe — trigger yang
  // mengisinya.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const transactions = pgTable('transactions', {
  id: uuid('id').defaultRandom().primaryKey(),
  type: text('type').notNull(),
  serialNo: text('serial_no'),
  inventoryId: uuid('inventory_id'),
  productName: text('product_name'),
  categoryId: uuid('category_id'),
  qty: integer('qty'),
  unit: text('unit'),
  addressFrom: text('address_from'),
  addressTo: text('address_to'),
  address: text('address'),
  batchNo: text('batch_no'),
  expDate: date('exp_date'),
  expDateOld: date('exp_date_old'),
  recipient: text('recipient'),
  doNumber: text('do_number'),
  qtyBefore: integer('qty_before'),
  qtyAfter: integer('qty_after'),
  adjType: text('adj_type'),
  reason: text('reason'),
  notes: text('notes'),
  warehouse: text('warehouse').default('C3').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  chamberId: uuid('chamber_id'),
  sku: text('sku'),
  // NOT NULL di DB (lihat migrations/2026-10-31_owners.sql); tidak ditandai
  // notNull di sini supaya insert lama tetap valid secara tipe — trigger yang
  // mengisinya.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const deliveryOrders = pgTable('delivery_orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  doNumber: text('do_number').notNull(),
  status: text('status').default('draft').notNull(),
  recipient: text('recipient').notNull(),
  pickupDate: date('pickup_date').notNull(),
  notes: text('notes'),
  signatureName: text('signature_name'),
  chamberId: uuid('chamber_id'),
  warehouse: text('warehouse'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  validatedBy: uuid('validated_by').references(() => users.id, { onDelete: 'set null' }),
  executedBy: uuid('executed_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  validatedAt: timestamp('validated_at', { withTimezone: true }),
  executedAt: timestamp('executed_at', { withTimezone: true }),
  // NOT NULL di DB (lihat migrations/2026-10-31_owners_tahap2.sql); diisi trigger bila kosong.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const deliveryOrderItems = pgTable('delivery_order_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  doId: uuid('do_id')
    .notNull()
    .references(() => deliveryOrders.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  serialNo: text('serial_no'),
  productName: text('product_name'),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  sku: text('sku'),
  address: text('address'),
  expDate: date('exp_date'),
  qtyOrder: integer('qty_order').notNull(),
  qtyActual: integer('qty_actual'),
  unit: text('unit'),
  notes: text('notes'),
  status: text('status').default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  isReserved: boolean('is_reserved').default(false).notNull(),
  sourceChamberIds: uuid('source_chamber_id').references(() => chambers.id, {
    onDelete: 'set null',
  }),
});

export const opnameSessions = pgTable('opname_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  sessionCode: text('session_code').notNull(),
  mode: text('mode').notNull(),
  status: text('status').default('open').notNull(),
  notes: text('notes'),
  warehouse: text('warehouse').default('C3').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  chamberId: uuid('chamber_id').references(() => chambers.id, { onDelete: 'set null' }),
});

export const opnameItems = pgTable('opname_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => opnameSessions.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  serialNo: text('serial_no'),
  address: text('address'),
  productName: text('product_name'),
  categoryId: uuid('category_id'),
  unit: text('unit'),
  qtySystem: integer('qty_system').default(0).notNull(),
  qtyActual: integer('qty_actual'),
  diff: integer('diff').generatedAlwaysAs(sql`COALESCE(qty_actual, 0) - qty_system`),
  status: text('status').default('pending'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  sku: text('sku'),
  expDate: date('exp_date'),
  expDateActual: date('exp_date_actual'),
  // NOT NULL di DB (lihat migrations/2026-10-31_owners_tahap2.sql); diisi trigger bila kosong.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const opnameAdjustments = pgTable('opname_adjustments', {
  id: uuid('id').defaultRandom().primaryKey(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => opnameSessions.id),
  opnameItemId: uuid('opname_item_id')
    .notNull()
    .references(() => opnameItems.id),
  inventoryId: uuid('inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  serialNo: text('serial_no'),
  address: text('address'),
  productName: text('product_name'),
  sku: text('sku'),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  unit: text('unit'),
  expDate: date('exp_date'),
  chamberId: uuid('chamber_id').references(() => chambers.id, { onDelete: 'set null' }),
  warehouse: text('warehouse'),
  qtySystem: integer('qty_system').default(0).notNull(),
  qtyActual: integer('qty_actual').default(0).notNull(),
  diff: integer('diff').generatedAlwaysAs(sql`qty_actual - qty_system`),
  adjustmentType: text('adjustment_type').notNull(),
  status: text('status').default('pending_approval').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewNotes: text('review_notes'),
});

export const adjustmentApprovals = pgTable('adjustment_approvals', {
  id: uuid('id').defaultRandom().primaryKey(),
  inventoryId: uuid('inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  serialNo: text('serial_no'),
  sku: text('sku'),
  productName: text('product_name').notNull(),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  unit: text('unit').notNull(),
  qtyBefore: integer('qty_before').notNull(),
  qtyAfter: integer('qty_after').notNull(),
  expDate: date('exp_date'),
  expDateOld: date('exp_date_old'),
  address: text('address').notNull(),
  chamberId: uuid('chamber_id').references(() => chambers.id, { onDelete: 'set null' }),
  warehouse: text('warehouse').default('C3').notNull(),
  adjType: text('adj_type').notNull(),
  notes: text('notes').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  status: text('status').default('pending_approval').notNull(), // pending_approval | approved | rejected | cancelled (cancelled = dibatalkan oleh pengajuan baru dengan serial yang sama)
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewNotes: text('review_notes'),
  // NOT NULL di DB (lihat migrations); diisi trigger bila kosong.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const warehouseTransfers = pgTable('warehouse_transfers', {
  id: uuid('id').defaultRandom().primaryKey(),
  transferCode: text('transfer_code').notNull(),
  token: text('token').notNull(),
  fromLocationId: uuid('from_location_id').references(() => locations.id, { onDelete: 'set null' }),
  toLocationId: uuid('to_location_id').references(() => locations.id, { onDelete: 'set null' }),
  fromChamberId: uuid('from_chamber_id').references(() => chambers.id, { onDelete: 'set null' }),
  status: text('status').default('draft').notNull(),
  notes: text('notes'),
  // Menandai apakah armada pengiriman ini pakai jalur tol penuh (full tol)
  // atau jalur biasa/campuran — dipakai untuk analisa biaya & waktu tempuh.
  fullTol: boolean('full_tol').default(false).notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  confirmedBy: uuid('confirmed_by').references(() => users.id, { onDelete: 'set null' }),
  receivedBy: uuid('received_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  receivedAt: timestamp('received_at', { withTimezone: true }),
  tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  // Ringkasan cepat: true kalau minimal 1 baris item pada transfer ini
  // ditandai ada ketidaksesuaian saat penerimaan (salah item/qty kurang/
  // lebih/tidak diterima), supaya daftar riwayat bisa memfilter tanpa join.
  hasDiscrepancy: boolean('has_discrepancy').default(false).notNull(),
});

export const warehouseTransferItems = pgTable('warehouse_transfer_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  transferId: uuid('transfer_id')
    .notNull()
    .references(() => warehouseTransfers.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  newInventoryId: uuid('new_inventory_id').references(() => inventory.id, { onDelete: 'set null' }),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  serialNo: text('serial_no'),
  productName: text('product_name'),
  sku: text('sku'),
  qtyTransfer: integer('qty_transfer').notNull(),
  qtyReceived: integer('qty_received'),
  unit: text('unit'),
  expDate: date('exp_date'),
  batchNo: text('batch_no'),
  addressFrom: text('address_from'),
  addressTo: text('address_to'),
  chamberToId: uuid('chamber_to_id').references(() => chambers.id, { onDelete: 'set null' }),
  status: text('status').default('pending').notNull(),
  // Ketidaksesuaian barang diterima vs. surat jalan: 'wrong_item' (salah
  // item/barang tidak sesuai), 'qty_short' (qty kurang), 'qty_over' (qty
  // lebih), 'qty_zero' (barang tidak diterima sama sekali), 'other'
  // (lainnya). null = diterima sesuai surat jalan, tanpa temuan.
  discrepancyType: text('discrepancy_type'),
  discrepancyNotes: text('discrepancy_notes'),
  // NOT NULL di DB (lihat migrations/2026-10-31_owners_tahap3.sql); diisi trigger bila kosong.
  ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
});

export const chamberSetupLogs = pgTable('chamber_setup_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  chamberId: uuid('chamber_id')
    .notNull()
    .references(() => chambers.id),
  action: text('action').notNull(),
  slotsCount: integer('slots_count'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// MPS (Management Pre Schedule) — WIP (barang inbound dalam perjalanan) diisi
// manual per produk per lokasi karena belum ada sumber data otomatis untuk WIP.
// product_key = SKU (lowercased) kalau ada, kalau tidak fallback ke nama produk
// (lowercased & trimmed) — dipakai supaya WIP tetap konsisten walau product_id
// null di beberapa baris inventory lama.
export const mpsWip = pgTable(
  'mps_wip',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'cascade' }),
    productKey: text('product_key').notNull(),
    productName: text('product_name'),
    sku: text('sku'),
    wipQty: integer('wip_qty').default(0).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    locationKeyIdx: uniqueIndex('mps_wip_location_key_idx').on(table.locationId, table.productKey),
  }),
);

// Rantai konversi satuan per produk, mis. Karton -> Pack -> Pcs.
// product_id nullable = baris "default" global (dipakai kalau produk tidak
// punya override sendiri). sort_order menentukan urutan level dari satuan
// terbesar ke terkecil supaya konversi bisa dihitung berantai (chain).
export const unitConversions = pgTable('unit_conversions', {
  id: uuid('id').defaultRandom().primaryKey(),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
  fromUnit: text('from_unit').notNull(),
  toUnit: text('to_unit').notNull(),
  factor: numeric('factor', { precision: 12, scale: 4 }).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const stockSnapshots = pgTable(
  'stock_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    snapshotDate: date('snapshot_date').notNull(),
    chamberId: uuid('chamber_id')
      .notNull()
      .references(() => chambers.id, { onDelete: 'cascade' }),
    totalQty: integer('total_qty').default(0).notNull(),
    itemCount: integer('item_count').default(0).notNull(),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('stock_snapshots_chamber_date_uq').on(t.chamberId, t.snapshotDate)],
);

export const stockSnapshotItems = pgTable(
  'stock_snapshot_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .references(() => stockSnapshots.id, { onDelete: 'cascade' }),
    inventoryId: uuid('inventory_id'),
    serialNo: text('serial_no'),
    chamberId: uuid('chamber_id'),
    productId: uuid('product_id'),
    categoryId: uuid('category_id'),
    sku: text('sku'),
    productName: text('product_name').notNull(),
    unit: text('unit'),
    qty: integer('qty').notNull(),
    address: text('address'),
    expDate: date('exp_date'),
    batchNo: text('batch_no'),
    productStatus: text('product_status'),
    // NOT NULL di DB (lihat migrations/2026-10-31_owners_tahap3.sql); diisi trigger bila kosong.
    ownerId: uuid('owner_id').references(() => owners.id, { onDelete: 'restrict' }),
  },
  (t) => [index('stock_snapshot_items_snapshot_idx').on(t.snapshotId)],
);
