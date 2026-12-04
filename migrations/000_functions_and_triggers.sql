-- Coldia WMS: PostgreSQL Extensions, Functions, and Triggers

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Function: apply_all_opname_adjustments
CREATE OR REPLACE FUNCTION public.apply_all_opname_adjustments(p_session_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_adj RECORD;
  v_result jsonb;
  v_approved int := 0;
  v_failed int := 0;
  v_errors jsonb := '[]'::jsonb;
BEGIN
  FOR v_adj IN
    SELECT id FROM opname_adjustments
    WHERE session_id = p_session_id
      AND status = 'pending_approval'
    ORDER BY created_at ASC
  LOOP
    BEGIN
      SELECT apply_opname_adjustment(v_adj.id, p_user_id) INTO v_result;

      IF (v_result->>'ok')::boolean THEN
        v_approved := v_approved + 1;
      ELSE
        v_failed := v_failed + 1;
        v_errors := v_errors || jsonb_build_object(
          'adj_id', v_adj.id,
          'error', v_result->>'error'
        );
      END IF;

    EXCEPTION WHEN OTHERS THEN
      -- Tangkap error level DB (termasuk FK violation) per item,
      -- supaya item lain tetap lanjut diproses
      v_failed := v_failed + 1;
      v_errors := v_errors || jsonb_build_object(
        'adj_id', v_adj.id,
        'error', SQLERRM
      );
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'approved', v_approved,
    'failed', v_failed,
    'errors', v_errors
  );
END;
$function$
;

-- Function: apply_opname_adjustment
CREATE OR REPLACE FUNCTION public.apply_opname_adjustment(p_adj_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$DECLARE
  v_adj       record;
  v_inv_id    uuid;
  v_warehouse text;
  v_sku       text;
  v_serial    text; -- Tambahan variabel untuk menampung serial nomor
BEGIN
  SELECT * INTO v_adj
  FROM opname_adjustments
  WHERE id = p_adj_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Adjustment tidak ditemukan');
  END IF;

  IF v_adj.status != 'pending_approval' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Status sudah ' || v_adj.status);
  END IF;

  SELECT warehouse INTO v_warehouse
  FROM opname_sessions
  WHERE id = v_adj.session_id;

  IF v_adj.inventory_id IS NOT NULL THEN
    SELECT p.sku INTO v_sku
    FROM inventory i
    JOIN products p ON p.id = i.product_id
    WHERE i.id = v_adj.inventory_id
    LIMIT 1;
  END IF;

  IF v_sku IS NULL AND v_adj.product_name IS NOT NULL THEN
    SELECT sku INTO v_sku
    FROM products
    WHERE name = v_adj.product_name
    LIMIT 1;
  END IF;

  -- ════════════════════════════════════════════════════════
  -- TIPE: update (item sudah ada di inventory)
  -- ════════════════════════════════════════════════════════
  IF v_adj.adjustment_type = 'update' AND v_adj.inventory_id IS NOT NULL THEN

    UPDATE inventory
    SET qty        = v_adj.qty_actual,
        exp_date   = COALESCE(v_adj.exp_date, exp_date),
        updated_at = now()
    WHERE id = v_adj.inventory_id;

    v_inv_id := v_adj.inventory_id;

    INSERT INTO transactions (
      type, serial_no, inventory_id,
      product_name, category_id, sku,
      qty, unit,
      address,
      qty_before, qty_after,
      exp_date,
      adj_type, reason,
      warehouse, chamber_id,
      created_by, created_at
    ) VALUES (
      'ADJ',
      v_adj.serial_no,
      v_adj.inventory_id,
      v_adj.product_name,
      v_adj.category_id,
      v_sku,
      ABS(v_adj.qty_actual - COALESCE(v_adj.qty_system, 0)),
      v_adj.unit,
      v_adj.address,
      COALESCE(v_adj.qty_system, 0),
      v_adj.qty_actual,
      v_adj.exp_date,
      'Stock Opname',
      'Opname adjustment (sesi: ' || v_adj.session_id || ')',
      COALESCE(v_adj.warehouse, v_warehouse),
      v_adj.chamber_id,
      p_user_id,
      now()
    );

  -- ════════════════════════════════════════════════════════
  -- TIPE: new (item baru ditemukan saat opname)
  -- ════════════════════════════════════════════════════════
  ELSIF v_adj.adjustment_type = 'new' THEN

    IF v_adj.qty_actual = 0 THEN
      UPDATE opname_adjustments
      SET status      = 'skipped',
          reviewed_at = now(),
          reviewed_by = p_user_id
      WHERE id = p_adj_id;
      RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'qty_actual=0 pada tipe new');
    END IF;

    -- 🛠️ PERBAIKAN: Generate serial_no otomatis jika bawaannya NULL / Kosong
    IF v_adj.serial_no IS NULL OR TRIM(v_adj.serial_no) = '' THEN
      v_serial := 'FND-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substring(md5(random()::text) from 1 for 6));
    ELSE
      v_serial := v_adj.serial_no;
    END IF;

    INSERT INTO inventory (
      serial_no, address, product_name, category_id,
      unit, exp_date, qty,
      chamber_id, warehouse,
      product_status,
      created_at, updated_at
    ) VALUES (
      v_serial, -- Menggunakan nomor serial yang aman
      COALESCE(v_adj.address, '(opname-unknown)'),
      v_adj.product_name,
      v_adj.category_id,
      v_adj.unit,
      v_adj.exp_date,
      v_adj.qty_actual,
      v_adj.chamber_id,
      COALESCE(v_adj.warehouse, v_warehouse),
      'release',
      now(), now()
    )
    RETURNING id INTO v_inv_id;

    IF v_adj.opname_item_id IS NOT NULL THEN
      UPDATE opname_items
      SET inventory_id = v_inv_id
      WHERE id = v_adj.opname_item_id;
    END IF;

    INSERT INTO transactions (
      type, serial_no, inventory_id,
      product_name, category_id, sku,
      qty, unit,
      address,
      qty_before, qty_after,
      exp_date,
      adj_type, reason,
      warehouse, chamber_id,
      created_by, created_at
    ) VALUES (
      'ADJ',
      v_serial, -- Menggunakan nomor serial yang sama
      v_inv_id,
      v_adj.product_name,
      v_adj.category_id,
      v_sku,
      v_adj.qty_actual,
      v_adj.unit,
      COALESCE(v_adj.address, '(opname-unknown)'),
      0,
      v_adj.qty_actual,
      v_adj.exp_date,
      'Stock Opname',
      'Item baru dari opname (sesi: ' || v_adj.session_id || ')',
      COALESCE(v_adj.warehouse, v_warehouse),
      v_adj.chamber_id,
      p_user_id,
      now()
    );

  END IF;

  UPDATE opname_adjustments
  SET status      = 'approved',
      reviewed_at = now(),
      reviewed_by = p_user_id
  WHERE id = p_adj_id;

  RETURN jsonb_build_object('ok', true, 'inventory_id', v_inv_id);
END;$function$
;

-- Function: generate_do_number
CREATE OR REPLACE FUNCTION public.generate_do_number()
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_date   text := TO_CHAR(NOW(), 'YYYYMMDD');
  v_seq    int;
  v_result text;
BEGIN
  -- Lock supaya tidak race condition
  PERFORM pg_advisory_xact_lock(hashtext('do_number_gen'));

  SELECT COALESCE(MAX(
    (regexp_match(do_number, 'DO-\d{8}-(\d+)'))[1]::int
  ), 0) + 1
  INTO v_seq
  FROM delivery_orders
  WHERE do_number LIKE 'DO-' || v_date || '-%';

  v_result := 'DO-' || v_date || '-' || LPAD(v_seq::text, 4, '0');
  RETURN v_result;
END;
$function$
;

-- Function: generate_opname_adjustments
CREATE OR REPLACE FUNCTION public.generate_opname_adjustments(p_session_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_count integer := 0;
  v_item  record;
BEGIN
  -- Loop semua opname_items yang bukan pending
  FOR v_item IN
    SELECT
      oi.*,
      inv.chamber_id,
      inv.warehouse,
      p.sku
    FROM opname_items oi
    LEFT JOIN inventory inv ON inv.id = oi.inventory_id
    LEFT JOIN products p    ON p.id   = inv.product_id
    WHERE oi.session_id = p_session_id
      AND oi.status     != 'pending'
      AND oi.qty_actual IS NOT NULL
  LOOP
    -- Skip jika sudah ada draft untuk item ini
    IF EXISTS (
      SELECT 1 FROM opname_adjustments
      WHERE opname_item_id = v_item.id
    ) THEN
      CONTINUE;
    END IF;

    INSERT INTO opname_adjustments (
      session_id, opname_item_id, inventory_id,
      serial_no, address, product_name, sku,
      category_id, unit, exp_date,
      chamber_id, warehouse,
      qty_system, qty_actual,
      adjustment_type, status
    ) VALUES (
      p_session_id,
      v_item.id,
      v_item.inventory_id,
      v_item.serial_no,
      v_item.address,
      v_item.product_name,
      v_item.sku,
      v_item.category_id,
      v_item.unit,
      v_item.exp_date,
      v_item.chamber_id,
      v_item.warehouse,
      v_item.qty_system,
      v_item.qty_actual,
      CASE
        WHEN v_item.inventory_id IS NULL THEN 'new'   -- serial tidak dikenal
        ELSE 'update'
      END,
      'pending_approval'
    );

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$
;

-- Function: generate_slots
CREATE OR REPLACE FUNCTION public.generate_slots()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare
  r record;
  p integer;
  l integer;
  s text;
  addr text;
begin
  for r in select * from public.racks loop
    for p in 1..r.total_plongs loop
      for l in 1..6 loop
        foreach s in array array['A','B','C','D'] loop
          addr := 'C3.' || r.rack_number || '.' || lpad(p::text,2,'0') || '.' || s || l;
          insert into public.pallet_slots
            (rack_id, rack_number, plong, level, sub, address)
          values
            (r.id, r.rack_number, p, l, s, addr)
          on conflict do nothing;
        end loop;
      end loop;
    end loop;
  end loop;
end;
$function$
;

-- Function: process_chamber_transfer
CREATE OR REPLACE FUNCTION public.process_chamber_transfer(p_inventory_id uuid, p_qty_transfer integer, p_target_slot_id uuid, p_reason text, p_warehouse text, p_from_chamber_id uuid, p_to_chamber_id uuid, p_created_by uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_inv           record;
  v_target_slot   record;
  v_new_serial    text;
  v_new_inv_id    uuid;
  v_trx_id        uuid;
BEGIN
  -- Lock & ambil data inventory asal
  SELECT * INTO v_inv
  FROM inventory
  WHERE id = p_inventory_id
  FOR UPDATE;

  IF v_inv IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Inventory tidak ditemukan');
  END IF;

  IF p_qty_transfer > v_inv.qty THEN
    RETURN json_build_object('success', false, 'message', 'Qty melebihi stok');
  END IF;

  -- Ambil data slot tujuan
  SELECT * INTO v_target_slot
  FROM pallet_slots
  WHERE id = p_target_slot_id;

  IF v_target_slot IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Slot tujuan tidak ditemukan');
  END IF;

  v_new_serial := v_inv.serial_no || '-TR';

  -- ✅ 1. Insert transaksi MOVE asal DULU (inventory_id masih ada)
  INSERT INTO transactions (
    type, serial_no, inventory_id,
    product_name, category_id,
    qty, unit,
    address_from, address_to, address,
    reason, warehouse, chamber_id, created_by
  ) VALUES (
    'MOVE', v_inv.serial_no, p_inventory_id,
    v_inv.product_name, v_inv.category_id,
    p_qty_transfer, v_inv.unit,
    v_inv.address, v_target_slot.address, v_target_slot.address,
    p_reason, p_warehouse, p_from_chamber_id, p_created_by
  ) RETURNING id INTO v_trx_id;

  -- ✅ 2. Baru kurangi / hapus inventory asal
  IF p_qty_transfer >= v_inv.qty THEN
    DELETE FROM inventory WHERE id = p_inventory_id;
  ELSE
    UPDATE inventory
    SET qty        = qty - p_qty_transfer,
        updated_at = now()
    WHERE id = p_inventory_id;
  END IF;

  -- ✅ 3. Buat inventory baru di chamber tujuan
  INSERT INTO inventory (
    serial_no, slot_id, address,
    product_id, category_id, product_name,
    qty, unit, exp_date, batch_no, notes,
    warehouse, chamber_id,
    product_status, status_reason,
    created_by
  ) VALUES (
    v_new_serial, p_target_slot_id, v_target_slot.address,
    v_inv.product_id, v_inv.category_id, v_inv.product_name,
    p_qty_transfer, v_inv.unit, v_inv.exp_date, v_inv.batch_no, v_inv.notes,
    p_warehouse, p_to_chamber_id,
    v_inv.product_status, v_inv.status_reason,
    p_created_by
  ) RETURNING id INTO v_new_inv_id;

  -- ✅ 4. Insert transaksi IN chamber tujuan (v_new_inv_id sudah ada)
  INSERT INTO transactions (
    type, serial_no, inventory_id,
    product_name, category_id,
    qty, unit,
    address, reason, warehouse, chamber_id, created_by
  ) VALUES (
    'IN', v_new_serial, v_new_inv_id,
    v_inv.product_name, v_inv.category_id,
    p_qty_transfer, v_inv.unit,
    v_target_slot.address,
    'Transfer dari ' || v_inv.address,
    p_warehouse, p_to_chamber_id, p_created_by
  );

  -- ✅ 5. Update status slot tujuan jadi occupied
 UPDATE pallet_slots
SET is_occupied = true
WHERE id = p_target_slot_id;

  RETURN json_build_object(
    'success',          true,
    'new_inventory_id', v_new_inv_id,
    'new_serial_no',    v_new_serial,
    'from_address',     v_inv.address,
    'to_address',       v_target_slot.address
  );

EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$function$
;

-- Function: process_inbound
CREATE OR REPLACE FUNCTION public.process_inbound(p_serial_no text, p_slot_id uuid, p_address text, p_product_id uuid, p_category_id uuid, p_product_name text, p_qty integer, p_unit text, p_exp_date date, p_batch_no text, p_notes text, p_warehouse text, p_chamber_id uuid, p_created_by uuid, p_sku text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_inventory_id uuid;
  v_trx_id       uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pallet_slots WHERE id = p_slot_id) THEN
    RETURN json_build_object('success', false, 'message', 'Slot tidak ditemukan');
  END IF;

  INSERT INTO inventory (
    serial_no, slot_id, address,
    product_id, category_id, product_name,
    qty, unit, exp_date, batch_no, notes,
    warehouse, chamber_id, created_by
  ) VALUES (
    p_serial_no, p_slot_id, p_address,
    p_product_id, p_category_id, p_product_name,
    p_qty, p_unit, p_exp_date, p_batch_no, p_notes,
    p_warehouse, p_chamber_id, p_created_by
  ) RETURNING id INTO v_inventory_id;

  UPDATE pallet_slots SET is_occupied = true WHERE id = p_slot_id;

  INSERT INTO transactions (
    type, serial_no, inventory_id,
    product_name, category_id, sku,
    qty, unit, address, batch_no, exp_date,
    notes, warehouse, chamber_id, created_by
  ) VALUES (
    'IN', p_serial_no, v_inventory_id,
    p_product_name, p_category_id, p_sku,
    p_qty, p_unit, p_address, p_batch_no, p_exp_date,
    p_notes, p_warehouse, p_chamber_id, p_created_by
  ) RETURNING id INTO v_trx_id;

  RETURN json_build_object(
    'success', true,
    'inventory_id', v_inventory_id,
    'transaction_id', v_trx_id,
    'serial_no', p_serial_no
  );
EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$function$
;

-- Function: process_inbound
CREATE OR REPLACE FUNCTION public.process_inbound(p_serial_no text, p_slot_id uuid, p_address text, p_product_id uuid, p_category_id uuid, p_product_name text, p_qty integer, p_unit text, p_exp_date date, p_batch_no text, p_notes text, p_warehouse text, p_chamber_id uuid, p_created_by uuid, p_status text, p_sku text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_inventory_id uuid;
  v_trx_id       uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pallet_slots WHERE id = p_slot_id) THEN
    RETURN json_build_object('success', false, 'message', 'Slot tidak ditemukan');
  END IF;

  INSERT INTO inventory (
    serial_no, slot_id, address,
    product_id, category_id, product_name,
    qty, unit, exp_date, batch_no, notes,
    warehouse, chamber_id, created_by, product_status
  ) VALUES (
    p_serial_no, p_slot_id, p_address,
    p_product_id, p_category_id, p_product_name,
    p_qty, p_unit, p_exp_date, p_batch_no, p_notes,
    p_warehouse, p_chamber_id, p_created_by,
    COALESCE(p_status, 'release')
  ) RETURNING id INTO v_inventory_id;

  UPDATE pallet_slots SET is_occupied = true WHERE id = p_slot_id;

  INSERT INTO transactions (
    type, serial_no, inventory_id,
    product_name, category_id, sku,
    qty, unit, address, batch_no, exp_date,
    notes, warehouse, chamber_id, created_by
  ) VALUES (
    'IN', p_serial_no, v_inventory_id,
    p_product_name, p_category_id, p_sku,
    p_qty, p_unit, p_address, p_batch_no, p_exp_date,
    p_notes, p_warehouse, p_chamber_id, p_created_by
  ) RETURNING id INTO v_trx_id;

  RETURN json_build_object(
    'success', true,
    'inventory_id', v_inventory_id,
    'transaction_id', v_trx_id,
    'serial_no', p_serial_no
  );
EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$function$
;

-- Function: process_outbound
CREATE OR REPLACE FUNCTION public.process_outbound(p_inventory_id uuid, p_qty_out integer, p_serial_no text, p_product_name text, p_category_id uuid, p_unit text, p_address text, p_recipient text, p_do_number text, p_warehouse text, p_chamber_id uuid, p_created_by uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_current_qty integer;
  v_trx_id      uuid;
BEGIN
  -- Lock row supaya tidak ada race condition
  SELECT qty INTO v_current_qty
  FROM inventory
  WHERE id = p_inventory_id
  FOR UPDATE;

  IF v_current_qty IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Inventory tidak ditemukan');
  END IF;

  IF p_qty_out > v_current_qty THEN
    RETURN json_build_object('success', false, 'message', 'Qty melebihi stok');
  END IF;

  -- 1. Insert transaksi DULU sebelum hapus/update inventory
  INSERT INTO transactions (
    type, serial_no, inventory_id, product_name, category_id,
    qty, unit, address, recipient, do_number,
    warehouse, chamber_id, created_by
  ) VALUES (
    'OUT', p_serial_no, p_inventory_id, p_product_name, p_category_id,
    p_qty_out, p_unit, p_address, p_recipient, p_do_number,
    p_warehouse, p_chamber_id, p_created_by
  ) RETURNING id INTO v_trx_id;

  -- 2. Baru update atau hapus inventory
  IF p_qty_out >= v_current_qty THEN
    DELETE FROM inventory WHERE id = p_inventory_id;
  ELSE
    UPDATE inventory SET qty = v_current_qty - p_qty_out WHERE id = p_inventory_id;
  END IF;

  RETURN json_build_object('success', true, 'transaction_id', v_trx_id);

EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$function$
;

-- Function: process_outbound
CREATE OR REPLACE FUNCTION public.process_outbound(p_inventory_id uuid, p_qty_out integer, p_serial_no text, p_product_name text, p_category_id uuid, p_unit text, p_address text, p_recipient text, p_do_number text, p_warehouse text, p_chamber_id uuid, p_created_by uuid, p_sku text, p_notes text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$DECLARE
  v_current_qty integer;
  v_trx_id      uuid;
BEGIN
  SELECT qty INTO v_current_qty
  FROM inventory
  WHERE id = p_inventory_id
  FOR UPDATE;

  IF v_current_qty IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Inventory tidak ditemukan');
  END IF;

  IF p_qty_out > v_current_qty THEN
    RETURN json_build_object('success', false, 'message', 'Qty melebihi stok');
  END IF;

  INSERT INTO transactions (
    type, serial_no, inventory_id, product_name, category_id,
    qty, unit, address, recipient, do_number,
    warehouse, chamber_id, created_by, sku, notes
  ) VALUES (
    'OUT', p_serial_no, p_inventory_id, p_product_name, p_category_id,
    p_qty_out, p_unit, p_address, p_recipient, p_do_number,
    p_warehouse, p_chamber_id, p_created_by, p_sku, p_notes
  ) RETURNING id INTO v_trx_id;

  IF p_qty_out >= v_current_qty THEN
    DELETE FROM inventory WHERE id = p_inventory_id;
  ELSE
    UPDATE inventory SET qty = v_current_qty - p_qty_out WHERE id = p_inventory_id;
  END IF;

  RETURN json_build_object('success', true, 'transaction_id', v_trx_id);

EXCEPTION WHEN OTHERS THEN
  RETURN json_build_object('success', false, 'message', SQLERRM);
END;$function$
;

-- Function: release_inventory_reserve
CREATE OR REPLACE FUNCTION public.release_inventory_reserve(p_inventory_id uuid, p_qty_release integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  UPDATE inventory
  SET reserved_qty = GREATEST(reserved_qty - p_qty_release, 0)
  WHERE id = p_inventory_id;
END;
$function$
;

-- Function: reserve_inventory
CREATE OR REPLACE FUNCTION public.reserve_inventory(p_inventory_id uuid, p_qty_reserve integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_qty          integer;
  v_reserved     integer;
  v_available    integer;
BEGIN
  SELECT qty, reserved_qty INTO v_qty, v_reserved
  FROM inventory
  WHERE id = p_inventory_id
  FOR UPDATE;

  IF v_qty IS NULL THEN
    RETURN json_build_object('success', false, 'message', 'Inventory tidak ditemukan');
  END IF;

  v_available := v_qty - v_reserved;

  IF p_qty_reserve > v_available THEN
    RETURN json_build_object(
      'success', false,
      'message', format('Stok tidak cukup. Tersedia: %s, diminta: %s', v_available, p_qty_reserve)
    );
  END IF;

  UPDATE inventory
  SET reserved_qty = reserved_qty + p_qty_reserve
  WHERE id = p_inventory_id;

  RETURN json_build_object(
    'success',   true,
    'reserved',  p_qty_reserve,
    'available', v_available - p_qty_reserve
  );
END;
$function$
;

-- Function: set_default_owner
CREATE OR REPLACE FUNCTION public.set_default_owner()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_setting text;
  v_inv_id  uuid;
BEGIN
  IF NEW.owner_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_setting := NULLIF(current_setting('app.owner_id', true), '');
  IF v_setting IS NOT NULL THEN
    NEW.owner_id := v_setting::uuid;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'transactions' THEN
    v_inv_id := NULLIF(to_jsonb(NEW)->>'inventory_id', '')::uuid;
    IF v_inv_id IS NOT NULL THEN
      SELECT i.owner_id INTO NEW.owner_id
      FROM public.inventory i
      WHERE i.id = v_inv_id;
    END IF;
  END IF;

  IF NEW.owner_id IS NULL THEN
    SELECT o.id INTO NEW.owner_id
    FROM public.owners o
    WHERE o.is_default
    LIMIT 1;
  END IF;

  RETURN NEW;
END;
$function$
;

-- Function: set_updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$
;

-- Function: sync_inventory_address_sort
CREATE OR REPLACE FUNCTION public.sync_inventory_address_sort()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.address_sort := (
    SELECT s.address_sort FROM pallet_slots s WHERE s.id = NEW.slot_id
  );
  RETURN NEW;
END;
$function$
;

-- Function: sync_slot_occupancy
CREATE OR REPLACE FUNCTION public.sync_slot_occupancy()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE pallet_slots
    SET item_count  = item_count + 1,
        total_qty   = total_qty + NEW.qty,
        is_occupied = true
    WHERE id = NEW.slot_id;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    UPDATE pallet_slots
    SET item_count  = GREATEST(item_count - 1, 0),
        total_qty   = GREATEST(total_qty - OLD.qty, 0),
        is_occupied = (item_count - 1) > 0
    WHERE id = OLD.slot_id;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Kalau slot berubah (MOVE)
    IF OLD.slot_id IS DISTINCT FROM NEW.slot_id THEN
      UPDATE pallet_slots
      SET item_count  = GREATEST(item_count - 1, 0),
          total_qty   = GREATEST(total_qty - OLD.qty, 0),
          is_occupied = (item_count - 1) > 0
      WHERE id = OLD.slot_id;

      UPDATE pallet_slots
      SET item_count  = item_count + 1,
          total_qty   = total_qty + NEW.qty,
          is_occupied = true
      WHERE id = NEW.slot_id;

    -- Kalau qty berubah di slot yang sama (ADJ)
    ELSIF OLD.qty IS DISTINCT FROM NEW.qty THEN
      UPDATE pallet_slots
      SET total_qty = GREATEST(total_qty - OLD.qty + NEW.qty, 0)
      WHERE id = NEW.slot_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;

-- Trigger: delivery_orders.trg_set_default_owner
DROP TRIGGER IF EXISTS trg_set_default_owner ON public.delivery_orders;
CREATE TRIGGER trg_set_default_owner BEFORE INSERT ON public.delivery_orders FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: inventory.trg_inventory_address_sort
DROP TRIGGER IF EXISTS trg_inventory_address_sort ON public.inventory;
CREATE TRIGGER trg_inventory_address_sort BEFORE INSERT OR UPDATE OF slot_id ON public.inventory FOR EACH ROW EXECUTE FUNCTION sync_inventory_address_sort();

-- Trigger: inventory.trg_inventory_default_owner
DROP TRIGGER IF EXISTS trg_inventory_default_owner ON public.inventory;
CREATE TRIGGER trg_inventory_default_owner BEFORE INSERT ON public.inventory FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: inventory.trg_sync_slot_occupancy
DROP TRIGGER IF EXISTS trg_sync_slot_occupancy ON public.inventory;
CREATE TRIGGER trg_sync_slot_occupancy AFTER INSERT OR DELETE OR UPDATE ON public.inventory FOR EACH ROW EXECUTE FUNCTION sync_slot_occupancy();

-- Trigger: opname_items.trg_set_default_owner
DROP TRIGGER IF EXISTS trg_set_default_owner ON public.opname_items;
CREATE TRIGGER trg_set_default_owner BEFORE INSERT ON public.opname_items FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: stock_snapshot_items.trg_ssi_default_owner
DROP TRIGGER IF EXISTS trg_ssi_default_owner ON public.stock_snapshot_items;
CREATE TRIGGER trg_ssi_default_owner BEFORE INSERT ON public.stock_snapshot_items FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: transactions.trg_transactions_default_owner
DROP TRIGGER IF EXISTS trg_transactions_default_owner ON public.transactions;
CREATE TRIGGER trg_transactions_default_owner BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: warehouse_transfer_items.trg_set_default_owner
DROP TRIGGER IF EXISTS trg_set_default_owner ON public.warehouse_transfer_items;
CREATE TRIGGER trg_set_default_owner BEFORE INSERT ON public.warehouse_transfer_items FOR EACH ROW EXECUTE FUNCTION set_default_owner();

-- Trigger: warehouse_transfer_items.trg_wti_default_owner
DROP TRIGGER IF EXISTS trg_wti_default_owner ON public.warehouse_transfer_items;
CREATE TRIGGER trg_wti_default_owner BEFORE INSERT ON public.warehouse_transfer_items FOR EACH ROW EXECUTE FUNCTION set_default_owner();

