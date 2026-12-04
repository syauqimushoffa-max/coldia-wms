import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireRole } from '@/lib/authz';
import { db } from '@/lib/db';
import { sql, eq, and, inArray, ilike, gt } from 'drizzle-orm';
import {
  inventory,
  palletSlots,
  opnameAdjustments,
  opnameItems,
  opnameSessions,
  products,
  owners,
  deliveryOrders,
  deliveryOrderItems,
} from '@/lib/db/schema';
import {
  checkOwnerAllowedAtChamber,
  getLocationDefaultOwnerId,
  getLocationIdOfChamber,
} from '@/lib/locationOwners';

async function resyncInventorySlots(inventoryIds: (string | null)[]) {
  const ids = Array.from(new Set(inventoryIds.filter((id): id is string => !!id)));
  if (!ids.length) return;

  const rows = await db.select().from(inventory).where(inArray(inventory.id, ids));

  const touchedSlotIds = new Set<string>();
  for (const row of rows) {
    if (row.slotId) touchedSlotIds.add(row.slotId);
  }

  for (const slotId of Array.from(touchedSlotIds)) {
    const invRows = await db
      .select({ qty: inventory.qty })
      .from(inventory)
      .where(and(eq(inventory.slotId, slotId), gt(inventory.qty, 0)));
    const itemCount = invRows.length;
    const totalQty = invRows.reduce((sum, r) => sum + (r.qty || 0), 0);
    await db
      .update(palletSlots)
      .set({ itemCount, totalQty, isOccupied: itemCount > 0 })
      .where(eq(palletSlots.id, slotId));
  }
}
function normalizeProductName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function resolveFoundingProductId(
  sku: string | null | undefined,
  productName: string | null | undefined,
): Promise<string | null> {
  if (sku && sku.trim()) {
    const [bySku] = await db
      .select({ id: products.id })
      .from(products)
      .where(ilike(products.sku, sku.trim()))
      .limit(1);
    if (bySku?.id) return bySku.id;
  }

  const nameNorm = normalizeProductName(productName);
  if (!nameNorm) return null;

  const candidates = await db.select({ id: products.id, name: products.name }).from(products);
  const match = candidates.find((p) => normalizeProductName(p.name) === nameNorm);
  return match?.id ?? null;
}

function buildAdjustmentSerialNo(raw: string | null | undefined) {
  const trimmed = raw?.trim();
  if (trimmed) return trimmed;

  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = Math.random().toString(36).toUpperCase().slice(2, 8);
  return `FND-${datePart}-${randomPart}`;
}

async function isNewOpnameAdjustment(adjustment: any): Promise<boolean> {
  if (adjustment.adjustmentType === 'new') return true;
  if (adjustment.inventoryId || !adjustment.opnameItemId) return false;

  const [opnameItem] = await db
    .select({ notes: opnameItems.notes })
    .from(opnameItems)
    .where(eq(opnameItems.id, adjustment.opnameItemId));

  return opnameItem?.notes?.includes('[TEMUAN]') ?? false;
}

function pgErrorMessage(err: any): string {
  const pg = err?.cause ?? err;
  return pg?.detail
    ? `${pg.message} (${pg.detail})`
    : pg?.message || err?.message || 'Terjadi kesalahan';
}

async function applyNewOpnameAdjustment(adjustment: any, userId: string) {
  return db.transaction(async (tx) => {
    return applyNewOpnameAdjustmentTx(tx, adjustment, userId);
  });
}

async function applyNewOpnameAdjustmentTx(tx: any, adjustment: any, userId: string) {
  const [currentAdj] = await tx
    .select({ status: opnameAdjustments.status })
    .from(opnameAdjustments)
    .where(eq(opnameAdjustments.id, adjustment.id));

  if (!currentAdj) {
    return { ok: false, error: 'Adjustment tidak ditemukan' };
  }
  if (currentAdj.status !== 'pending_approval') {
    return { ok: false, error: 'Adjustment ini sudah diproses sebelumnya (bukan lagi pending)' };
  }

  const qtyActual = Number(adjustment.qtyActual ?? 0);
  if (qtyActual <= 0) {
    await tx
      .update(opnameAdjustments)
      .set({
        status: 'approved',
        reviewedAt: new Date(),
        reviewedBy: userId,
      })
      .where(eq(opnameAdjustments.id, adjustment.id));

    return { ok: true, skipped: true, reason: 'qty_actual=0 pada tipe new' };
  }

  const [sessionRow] = await tx
    .select({ warehouse: opnameSessions.warehouse, chamberId: opnameSessions.chamberId })
    .from(opnameSessions)
    .where(eq(opnameSessions.id, adjustment.sessionId));

  const [oi] = adjustment.opnameItemId
    ? await tx
        .select({
          ownerId: opnameItems.ownerId,
          expDateActual: opnameItems.expDateActual,
          expDate: opnameItems.expDate,
          sku: opnameItems.sku,
          address: opnameItems.address,
          productName: opnameItems.productName,
          categoryId: opnameItems.categoryId,
          unit: opnameItems.unit,
        })
        .from(opnameItems)
        .where(eq(opnameItems.id, adjustment.opnameItemId))
    : [];

  const serialNo = buildAdjustmentSerialNo(adjustment.serialNo);
  const warehouse = adjustment.warehouse ?? sessionRow?.warehouse ?? 'C3';
  const address = adjustment.address ?? oi?.address ?? '(opname-unknown)';
  const productName = adjustment.productName ?? oi?.productName ?? 'Unknown';
  // inventory.unit NOT NULL — jangan sampai insert gagal karena unit kosong.
  const resolvedUnit: string = adjustment.unit ?? oi?.unit ?? 'Karton';
  const resolvedCategoryId: string | null = adjustment.categoryId ?? oi?.categoryId ?? null;

  const resolvedChamberId: string | null = adjustment.chamberId ?? sessionRow?.chamberId ?? null;

  let resolvedSlotId: string | null = null;
  if (resolvedChamberId && address && address !== '(opname-unknown)') {
    const [slotRow] = await tx
      .select({ id: palletSlots.id })
      .from(palletSlots)
      .where(
        sql`${palletSlots.address} = ${address} AND ${palletSlots.chamberId} = ${resolvedChamberId}`,
      )
      .limit(1);
    resolvedSlotId = slotRow?.id ?? null;
  }

  let resolvedExpDate: string | null = adjustment.expDate ?? null;
  let resolvedSku: string | null = adjustment.sku ?? null;

  const resolvedOwnerId: string | null = oi?.ownerId ?? null;
  if (!resolvedExpDate) resolvedExpDate = oi?.expDateActual ?? oi?.expDate ?? null;
  if (!resolvedSku) resolvedSku = oi?.sku ?? null;

  const resolvedProductId = await resolveFoundingProductId(resolvedSku, productName);

  const inventoryResult = await tx.execute(sql`
    INSERT INTO inventory (
      serial_no, slot_id, address, product_id, product_name, category_id,
      unit, exp_date, qty,
      chamber_id, warehouse,
      product_status, owner_id, created_by, created_at, updated_at
    ) VALUES (
      ${serialNo}::text,
      ${resolvedSlotId}::uuid,
      ${address}::text,
      ${resolvedProductId}::uuid,
      ${productName}::text,
      ${resolvedCategoryId}::uuid,
      ${resolvedUnit}::text,
      ${resolvedExpDate}::date,
      ${qtyActual}::integer,
      ${resolvedChamberId}::uuid,
      ${warehouse}::text,
      'release'::text,
      ${resolvedOwnerId}::uuid,
      ${userId}::uuid,
      now(),
      now()
    ) RETURNING id
  `);

  const inventoryId = (inventoryResult.rows[0] as any)?.id;
  if (!inventoryId) {
    throw new Error('Gagal membuat inventory dari adjustment founding');
  }

  if (resolvedSlotId) {
    const invRows = await tx
      .select({ qty: inventory.qty })
      .from(inventory)
      .where(eq(inventory.slotId, resolvedSlotId));
    const itemCount = invRows.length;
    const totalQty = invRows.reduce(
      (sum: number, r: { qty: number | null }) => sum + (r.qty || 0),
      0,
    );
    await tx
      .update(palletSlots)
      .set({ itemCount, totalQty, isOccupied: itemCount > 0 })
      .where(eq(palletSlots.id, resolvedSlotId));
  }

  if (adjustment.opnameItemId) {
    await tx
      .update(opnameItems)
      .set({ inventoryId })
      .where(eq(opnameItems.id, adjustment.opnameItemId));
  }

  await tx.execute(sql`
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
      'ADJ'::text,
      ${serialNo}::text,
      ${inventoryId}::uuid,
      ${productName}::text,
      ${resolvedCategoryId}::uuid,
      ${resolvedSku}::text,
      ${qtyActual}::integer,
      ${resolvedUnit}::text,
      ${address}::text,
      0::integer,
      ${qtyActual}::integer,
      ${resolvedExpDate}::date,
      'Stock Opname'::text,
      ${`Item baru dari opname (sesi: ${adjustment.sessionId})`}::text,
      ${warehouse}::text,
      ${resolvedChamberId}::uuid,
      ${userId}::uuid,
      now()
    )
  `);

  await tx
    .update(opnameAdjustments)
    .set({
      status: 'approved',
      reviewedAt: new Date(),
      reviewedBy: userId,
    })
    .where(eq(opnameAdjustments.id, adjustment.id));

  return { ok: true, inventory_id: inventoryId };
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { fn, params } = await req.json();
  const userId = (session.user as any).id;

  for (const k of ['p_user_id', 'p_created_by']) {
    if (k in params) params[k] = userId;
  }

  // Peta fungsi -> role yang diizinkan. Default deny untuk fungsi tidak terdaftar.
  const FN_ROLES: Record<string, string[]> = {
    process_inbound: ['operator', 'admin', 'supervisor', 'superadmin'],
    process_outbound: ['admin', 'supervisor', 'superadmin'],
    process_chamber_transfer: ['admin', 'supervisor', 'superadmin'],
    reserve_inventory: ['admin', 'supervisor', 'superadmin'],
    release_inventory_reserve: ['admin', 'supervisor', 'superadmin'],
    generate_do_number: ['operator', 'admin', 'supervisor', 'superadmin'],
    apply_opname_adjustment: ['admin', 'supervisor', 'superadmin'],
    apply_all_opname_adjustments: ['admin', 'supervisor', 'superadmin'],
    generate_opname_adjustments: ['operator', 'admin', 'supervisor', 'superadmin'],
  };
  const allowedRoles = FN_ROLES[fn];
  if (!allowedRoles) {
    return NextResponse.json({ error: 'Forbidden: unknown function ' + fn }, { status: 403 });
  }
  const callerRole = (session.user as any).role;
  if (!allowedRoles.includes(callerRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    let result;

    switch (fn) {
      case 'process_inbound': {
        let ownerId: string | null = params.p_owner_id ?? null;
        result = await db.transaction(async (tx) => {
          if (ownerId) {
            const msg = await checkOwnerAllowedAtChamber(tx, ownerId, params.p_chamber_id);
            if (msg) return { success: false, message: msg };
          } else {
            const locId = await getLocationIdOfChamber(tx, params.p_chamber_id);
            ownerId = await getLocationDefaultOwnerId(tx, locId);
          }
          if (ownerId) {
            const [ownerRow] = await tx
              .select({ id: owners.id, isActive: owners.isActive })
              .from(owners)
              .where(eq(owners.id, ownerId));
            if (!ownerRow || !ownerRow.isActive) {
              return { success: false, message: 'Pemilik barang tidak valid atau nonaktif' };
            }
            await tx.execute(sql`SELECT set_config('app.owner_id', ${ownerId}::text, true)`);
          }

          // Anti-duplicate protection:
          // 1. Check if the exact same serial number was already used
          if (params.p_serial_no) {
            const existingSerial = await tx.execute(sql`
              SELECT id FROM transactions WHERE serial_no = ${params.p_serial_no}::text LIMIT 1
            `);
            if (existingSerial.rows.length > 0) {
              return {
                success: false,
                is_duplicate: true,
                message: `Serial number ${params.p_serial_no} sudah pernah diproses.`,
              };
            }
          }

          // 2. Lock the pallet slot row to serialize concurrent inbound requests on the same slot
          if (params.p_slot_id) {
            await tx.execute(
              sql`SELECT id FROM pallet_slots WHERE id = ${params.p_slot_id}::uuid FOR UPDATE`,
            );
          }

          // 3. Fast check: prevent rapid burst duplicates on the same slot & product within 4 seconds
          if (params.p_chamber_id && params.p_address && params.p_product_name && params.p_qty) {
            const recentTrx = await tx.execute(sql`
              SELECT id, serial_no
              FROM transactions
              WHERE type = 'IN'
                AND chamber_id = ${params.p_chamber_id}::uuid
                AND address = ${params.p_address}::text
                AND product_name = ${params.p_product_name}::text
                AND qty = ${params.p_qty}::integer
                AND created_at >= NOW() - INTERVAL '4 seconds'
              ORDER BY created_at DESC
              LIMIT 1
            `);

            if (recentTrx.rows.length > 0) {
              const existing = recentTrx.rows[0] as { id: string; serial_no: string };
              return {
                success: false,
                is_duplicate: true,
                message: `Duplicate request terdeteksi. Transaksi barang masuk untuk ${params.p_product_name} di slot ${params.p_address} baru saja berhasil diproses (SN: ${existing.serial_no}).`,
              };
            }
          }

          const r = await tx.execute(sql`SELECT public.process_inbound(
            ${params.p_serial_no}::text,
            ${params.p_slot_id}::uuid,
            ${params.p_address}::text,
            ${params.p_product_id ?? null}::uuid,
            ${params.p_category_id}::uuid,
            ${params.p_product_name}::text,
            ${params.p_qty}::integer,
            ${params.p_unit}::text,
            ${params.p_exp_date}::date,
            ${params.p_batch_no ?? null}::text,
            ${params.p_notes ?? null}::text,
            ${params.p_warehouse}::text,
            ${params.p_chamber_id}::uuid,
            ${params.p_created_by ?? null}::uuid,
            ${params.p_status ?? 'release'}::text,
            ${params.p_sku ?? null}::text
          ) AS result`);
          return (r.rows[0] as any)?.result;
        });
        break;
      }

      case 'process_outbound': {
        const [outInv] = await db
          .select({
            ownerId: inventory.ownerId,
            chamberId: inventory.chamberId,
            qty: inventory.qty,
            reservedQty: inventory.reservedQty,
          })
          .from(inventory)
          .where(eq(inventory.id, params.p_inventory_id));
        if (!outInv) return NextResponse.json({ error: 'Inventory tidak ditemukan' }, { status: 404 });
        if (outInv.ownerId) {
          const outMsg = await checkOwnerAllowedAtChamber(db, outInv.ownerId, params.p_chamber_id ?? outInv.chamberId);
          if (outMsg) return NextResponse.json({ error: outMsg }, { status: 403 });
        }

        // Serial yang sudah masuk Job Order boleh dikeluarkan lagi dari
        // Barang Keluar manual selama masih ada sisa stok belum terikat DO.
        const serial = typeof params.p_serial_no === 'string' ? params.p_serial_no.trim() : '';
        if (serial) {
          const [inJobOrder] = await db
            .select({ doNumber: deliveryOrders.doNumber, status: deliveryOrders.status })
            .from(deliveryOrderItems)
            .innerJoin(deliveryOrders, eq(deliveryOrderItems.doId, deliveryOrders.id))
            .where(
              and(
                sql`trim(${deliveryOrderItems.serialNo}) = ${serial}`,
                sql`${deliveryOrders.status} <> 'cancelled'`,
              ),
            )
            .limit(1);
          // Serial boleh dipakai lagi di DO/Barang Keluar lain selama masih
          // ada sisa stok yang belum terikat DO. Yang ditolak hanya jika
          // seluruh stoknya sudah terserap.
          if (inJobOrder) {
            const sisa = (outInv.qty ?? 0) - (outInv.reservedQty ?? 0);
            if (sisa <= 0) {
              return NextResponse.json(
                {
                  error: `Serial ${serial} seluruh stoknya sudah terikat Job Order ${inJobOrder.doNumber} (status: ${inJobOrder.status}). Tidak ada sisa yang bisa dikeluarkan.`,
                },
                { status: 409 },
              );
            }
          }
        }

        const r = await db.execute(sql`SELECT public.process_outbound(
          ${params.p_inventory_id}::uuid,
          ${params.p_qty_out}::integer,
          ${params.p_serial_no}::text,
          ${params.p_product_name}::text,
          ${params.p_category_id ?? null}::uuid,
          ${params.p_unit}::text,
          ${params.p_address}::text,
          ${params.p_recipient}::text,
          ${params.p_do_number}::text,
          ${params.p_warehouse}::text,
          ${params.p_chamber_id ?? null}::uuid,
          ${params.p_created_by ?? null}::uuid,
          ${params.p_sku ?? null}::text,
          ${params.p_notes ?? null}::text
        ) AS result`);
        result = (r.rows[0] as any)?.result;
        break;
      }

      case 'process_chamber_transfer': {
        result = await db.transaction(async (tx) => {
          const [src] = await tx
            .select({ ownerId: inventory.ownerId })
            .from(inventory)
            .where(eq(inventory.id, params.p_inventory_id));
          if (!src) {
            throw new Error('Inventory tidak ditemukan');
          }
          if (src.ownerId) {
            const fromMsg = await checkOwnerAllowedAtChamber(tx, src.ownerId, params.p_from_chamber_id);
            if (fromMsg) throw new Error(fromMsg);
            const toMsg = await checkOwnerAllowedAtChamber(tx, src.ownerId, params.p_to_chamber_id);
            if (toMsg) throw new Error(toMsg);
            await tx.execute(sql`SELECT set_config('app.owner_id', ${src.ownerId}::text, true)`);
          }
          const r = await tx.execute(sql`SELECT public.process_chamber_transfer(
            ${params.p_inventory_id}::uuid,
            ${params.p_qty_transfer}::integer,
            ${params.p_target_slot_id}::uuid,
            ${params.p_reason}::text,
            ${params.p_warehouse}::text,
            ${params.p_from_chamber_id}::uuid,
            ${params.p_to_chamber_id}::uuid,
            ${params.p_created_by ?? null}::uuid
          ) AS result`);
          return (r.rows[0] as any)?.result;
        });
        break;
      }

      case 'reserve_inventory': {
        const r = await db.execute(sql`SELECT public.reserve_inventory(
          ${params.p_inventory_id}::uuid,
          ${params.p_qty_reserve}::integer
        ) AS result`);
        result = (r.rows[0] as any)?.result;
        break;
      }

      case 'release_inventory_reserve': {
        await db.execute(sql`SELECT public.release_inventory_reserve(
          ${params.p_inventory_id}::uuid,
          ${params.p_qty_release}::integer
        )`);
        result = { success: true };
        break;
      }

      case 'generate_do_number': {
        const r = await db.execute(sql`SELECT public.generate_do_number() AS result`);
        result = (r.rows[0] as any)?.result;
        break;
      }

      case 'apply_opname_adjustment': {
        const [adj] = await db
          .select({
            id: opnameAdjustments.id,
            inventoryId: opnameAdjustments.inventoryId,
            adjustmentType: opnameAdjustments.adjustmentType,
            qtyActual: opnameAdjustments.qtyActual,
            serialNo: opnameAdjustments.serialNo,
            address: opnameAdjustments.address,
            productName: opnameAdjustments.productName,
            categoryId: opnameAdjustments.categoryId,
            unit: opnameAdjustments.unit,
            expDate: opnameAdjustments.expDate,
            chamberId: opnameAdjustments.chamberId,
            warehouse: opnameAdjustments.warehouse,
            sku: opnameAdjustments.sku,
            sessionId: opnameAdjustments.sessionId,
            opnameItemId: opnameAdjustments.opnameItemId,
            status: opnameAdjustments.status,
          })
          .from(opnameAdjustments)
          .where(eq(opnameAdjustments.id, params.p_adj_id));

        if (!adj) {
          result = { ok: false, error: 'Adjustment tidak ditemukan' };
          break;
        }

        if (adj.status !== 'pending_approval') {
          result = {
            ok: false,
            error: 'Adjustment ini sudah diproses sebelumnya (bukan lagi pending)',
          };
          break;
        }

        let resyncInventoryId: string | null = adj.inventoryId ?? null;
        if (await isNewOpnameAdjustment(adj)) {
          result = await applyNewOpnameAdjustment(adj, params.p_user_id ?? userId);
          resyncInventoryId = (result as any)?.inventory_id ?? resyncInventoryId;
        } else {
          const r = await db.execute(sql`SELECT public.apply_opname_adjustment(
            ${params.p_adj_id}::uuid,
            ${params.p_user_id ?? null}::uuid
          ) AS result`);
          result = (r.rows[0] as any)?.result;
          resyncInventoryId = (result as any)?.inventory_id ?? resyncInventoryId;
        }

        await resyncInventorySlots([resyncInventoryId]);
        break;
      }

      case 'apply_all_opname_adjustments': {
        const adjRows = await db
          .select({
            id: opnameAdjustments.id,
            inventoryId: opnameAdjustments.inventoryId,
            adjustmentType: opnameAdjustments.adjustmentType,
            qtyActual: opnameAdjustments.qtyActual,
            serialNo: opnameAdjustments.serialNo,
            address: opnameAdjustments.address,
            productName: opnameAdjustments.productName,
            categoryId: opnameAdjustments.categoryId,
            unit: opnameAdjustments.unit,
            expDate: opnameAdjustments.expDate,
            chamberId: opnameAdjustments.chamberId,
            warehouse: opnameAdjustments.warehouse,
            sku: opnameAdjustments.sku,
            sessionId: opnameAdjustments.sessionId,
            opnameItemId: opnameAdjustments.opnameItemId,
            status: opnameAdjustments.status,
          })
          .from(opnameAdjustments)
          .where(
            and(
              eq(opnameAdjustments.sessionId, params.p_session_id),

              eq(opnameAdjustments.status, 'pending_approval'),
            ),
          );

        let approved = 0;
        let failed = 0;
        const errors: any[] = [];
        const applied: {
          adj_id: string;
          opname_item_id: string | null;
          inventory_id: string | null;
        }[] = [];
        const resyncIds: (string | null)[] = [];

        for (const adj of adjRows) {
          try {
            let outcome: any;
            let inventoryId: string | null = adj.inventoryId ?? null;

            if (await isNewOpnameAdjustment(adj)) {
              outcome = await applyNewOpnameAdjustment(adj, params.p_user_id ?? userId);
              inventoryId = outcome?.inventory_id ?? inventoryId;
            } else {
              const r = await db.execute(sql`SELECT public.apply_opname_adjustment(
                ${adj.id}::uuid,
                ${params.p_user_id ?? null}::uuid
              ) AS result`);
              outcome = (r.rows[0] as any)?.result;
              inventoryId = outcome?.inventory_id ?? inventoryId;
            }

            if (outcome?.ok) {
              approved += 1;
              applied.push({
                adj_id: adj.id,
                opname_item_id: adj.opnameItemId ?? null,
                inventory_id: inventoryId,
              });
              resyncIds.push(inventoryId);
            } else {
              failed += 1;
              errors.push({
                adj_id: adj.id,
                error: outcome?.error || 'Gagal menerapkan adjustment',
              });
            }
          } catch (err: any) {
            failed += 1;
            errors.push({ adj_id: adj.id, error: pgErrorMessage(err) });
          }
        }

        result = {
          approved,
          failed,
          errors,
          applied,
        };

        await resyncInventorySlots(resyncIds);
        break;
      }

      case 'generate_opname_adjustments': {
        const r = await db.execute(sql`SELECT public.generate_opname_adjustments(
          ${params.p_session_id}::uuid
        ) AS result`);
        result = (r.rows[0] as any)?.result;
        break;
      }

      default:
        return NextResponse.json({ error: `Unknown function: ${fn}` }, { status: 400 });
    }

    return NextResponse.json({ data: result, error: null });
  } catch (err: any) {
    console.error(`RPC ${fn} error:`, err);
    return NextResponse.json({ data: null, error: pgErrorMessage(err) }, { status: 500 });
  }
}
