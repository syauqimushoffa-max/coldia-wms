-- Custom SQL migration file, put your code below! --

-- 1. Buang trigger + function legacy Supabase yang rusak.
--    Trigger ini mereferensi kolom raw_user_meta_data yang sudah tidak ada di tabel
--    users versi PostgreSQL sekarang -> SETIAP INSERT ke tabel users pasti gagal
--    selama trigger ini masih ada. Pembuatan baris profiles sekarang dilakukan
--    eksplisit oleh application code (lihat src/app/api/users/route.ts).
DROP TRIGGER IF EXISTS afterinsert ON users;
--> statement-breakpoint
DROP FUNCTION IF EXISTS handle_new_user();
--> statement-breakpoint

-- 2. Perbaiki FK warehouse_transfers yang masih mengarah ke profiles.id dengan NO ACTION
--    (peninggalan Supabase, tidak sinkron dengan Drizzle schema yang mendeklarasikan
--     SET NULL ke users.id). NO ACTION menyebabkan DELETE user gagal total jika user
--     tsb pernah membuat/konfirmasi/menerima warehouse transfer.
UPDATE warehouse_transfers SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE warehouse_transfers SET confirmed_by = NULL WHERE confirmed_by IS NOT NULL AND confirmed_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE warehouse_transfers SET received_by = NULL WHERE received_by IS NOT NULL AND received_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
ALTER TABLE warehouse_transfers DROP CONSTRAINT IF EXISTS warehouse_transfers_created_by_fkey;
--> statement-breakpoint
ALTER TABLE warehouse_transfers DROP CONSTRAINT IF EXISTS warehouse_transfers_confirmed_by_fkey;
--> statement-breakpoint
ALTER TABLE warehouse_transfers DROP CONSTRAINT IF EXISTS warehouse_transfers_received_by_fkey;
--> statement-breakpoint
ALTER TABLE warehouse_transfers
  ADD CONSTRAINT warehouse_transfers_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE warehouse_transfers
  ADD CONSTRAINT warehouse_transfers_confirmed_by_fkey
  FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE warehouse_transfers
  ADD CONSTRAINT warehouse_transfers_received_by_fkey
  FOREIGN KEY (received_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint

-- 3. Tambah FK profiles.id -> users.id yang TERNYATA TIDAK ADA sama sekali di DB
--    (Drizzle schema.ts mendeklarasikan onDelete: cascade, tapi constraint fisiknya
--     tidak pernah dibuat sejak migrasi Supabase -> Postgres. Akibatnya menghapus
--     user meninggalkan baris profiles yatim/orphan yang tidak bisa login tapi
--     masih muncul di daftar user).
DELETE FROM profiles WHERE id NOT IN (SELECT id FROM users);
--> statement-breakpoint
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_id_fkey;
--> statement-breakpoint
ALTER TABLE profiles
  ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE;
--> statement-breakpoint

-- 4. Tambah FK yang hilang untuk kolom *_by lain (created_by/validated_by/dsb).
--    Sudah dideklarasikan di Drizzle schema.ts dengan onDelete: set null, tapi
--    TIDAK PERNAH benar-benar dibuat sebagai constraint fisik di DB. Akibatnya
--    kalau user dihapus, kolom ini menyisakan UUID basi (tidak error, tapi tidak
--    ter-null juga) di seluruh riwayat transaksi/DO/opname/inventory/log setup.
UPDATE chamber_setup_logs SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE delivery_orders SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE delivery_orders SET validated_by = NULL WHERE validated_by IS NOT NULL AND validated_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE delivery_orders SET executed_by = NULL WHERE executed_by IS NOT NULL AND executed_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE inventory SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE inventory SET status_changed_by = NULL WHERE status_changed_by IS NOT NULL AND status_changed_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE opname_adjustments SET reviewed_by = NULL WHERE reviewed_by IS NOT NULL AND reviewed_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE opname_sessions SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE opname_sessions SET closed_by = NULL WHERE closed_by IS NOT NULL AND closed_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
UPDATE transactions SET created_by = NULL WHERE created_by IS NOT NULL AND created_by NOT IN (SELECT id FROM users);
--> statement-breakpoint
ALTER TABLE chamber_setup_logs DROP CONSTRAINT IF EXISTS chamber_setup_logs_created_by_fkey;
--> statement-breakpoint
ALTER TABLE chamber_setup_logs ADD CONSTRAINT chamber_setup_logs_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_created_by_fkey;
--> statement-breakpoint
ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_validated_by_fkey;
--> statement-breakpoint
ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_validated_by_fkey
  FOREIGN KEY (validated_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_executed_by_fkey;
--> statement-breakpoint
ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_executed_by_fkey
  FOREIGN KEY (executed_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_created_by_fkey;
--> statement-breakpoint
ALTER TABLE inventory ADD CONSTRAINT inventory_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_status_changed_by_fkey;
--> statement-breakpoint
ALTER TABLE inventory ADD CONSTRAINT inventory_status_changed_by_fkey
  FOREIGN KEY (status_changed_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE opname_adjustments DROP CONSTRAINT IF EXISTS opname_adjustments_reviewed_by_fkey;
--> statement-breakpoint
ALTER TABLE opname_adjustments ADD CONSTRAINT opname_adjustments_reviewed_by_fkey
  FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE opname_sessions DROP CONSTRAINT IF EXISTS opname_sessions_created_by_fkey;
--> statement-breakpoint
ALTER TABLE opname_sessions ADD CONSTRAINT opname_sessions_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE opname_sessions DROP CONSTRAINT IF EXISTS opname_sessions_closed_by_fkey;
--> statement-breakpoint
ALTER TABLE opname_sessions ADD CONSTRAINT opname_sessions_closed_by_fkey
  FOREIGN KEY (closed_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_created_by_fkey;
--> statement-breakpoint
ALTER TABLE transactions ADD CONSTRAINT transactions_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint

-- 5. Tambah kolom status ke profiles (dipakai untuk menonaktifkan user tanpa hapus data;
--    login otomatis diblokir untuk status = 'suspended', lihat src/lib/auth.ts).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
--> statement-breakpoint
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_status_check;
--> statement-breakpoint
ALTER TABLE profiles ADD CONSTRAINT profiles_status_check CHECK (status IN ('active', 'suspended'));
