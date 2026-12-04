import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  warehouseTransfers,
  warehouseTransferItems,
  inventory,
  transactions,
  palletSlots,
} from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  if (callerRole === 'operator') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // userId selalu dari session server — tidak pernah dari body
  const userId = (session.user as any).id;
  const { transfer_id } = await req.json();
  if (!transfer_id) {
    return NextResponse.json({ error: 'transfer_id required' }, { status: 400 });
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(warehouseTransfers)
        .where(eq(warehouseTransfers.id, transfer_id));

      if (!transfer) {
        throw new Error('NOT_FOUND');
      }

      // ── Guard idempotensi: cegah pemrosesan ganda kalau tombol diklik
      // dua kali / request diulang setelah sukses ──
      if (transfer.status !== 'draft') {
        throw new Error(`ALREADY_PROCESSED:${transfer.status}`);
      }

      const items = await tx
        .select()
        .from(warehouseTransferItems)
        .where(eq(warehouseTransferItems.transferId, transfer_id));

      // FIX: sama seperti di confirm-in — qty inventory di gudang asal
      // berkurang di sini, tapi pallet_slots (peta gudang) tidak pernah ikut
      // direkalkulasi, jadi peta gudang asal jadi tidak sinkron (masih
      // menampilkan total_qty lama) setelah barang keluar. Kumpulkan slot
      // yang tersentuh untuk direkalkulasi statistiknya di akhir transaksi.
      const touchedSlotIds = new Set<string>();

      for (const item of items) {
        // ── Item "Input Manual" (mis. dari gudang pusat Jombang yang belum
        // punya pencatatan inventory presisi per slot) tidak punya inventoryId,
        // jadi tidak ada stok sistem yang dipotong — tapi tetap dicatat sebagai
        // transaksi OUT untuk jejak audit ──
        if (item.inventoryId) {
          const [inv] = await tx
            .select({ qty: inventory.qty, slotId: inventory.slotId })
            .from(inventory)
            .where(eq(inventory.id, item.inventoryId));

          if (inv) {
            const newQty = (inv.qty ?? 0) - item.qtyTransfer;

            if (newQty < 0) {
              throw new Error(
                `INSUFFICIENT_STOCK:Stok tidak mencukupi untuk ${item.productName} (serial: ${item.serialNo})`,
              );
            }

            await tx
              .update(inventory)
              .set({ qty: newQty, updatedAt: new Date() })
              .where(eq(inventory.id, item.inventoryId));

            if (inv.slotId) touchedSlotIds.add(inv.slotId);
          }
        }

        await tx.insert(transactions).values({
          type: 'OUT',
          serialNo: item.serialNo,
          inventoryId: item.inventoryId,
          productName: item.productName ?? '',
          sku: item.sku,
          categoryId: item.categoryId,
          qty: item.qtyTransfer,
          unit: item.unit ?? '',
          address: item.addressFrom ?? '(input manual — tanpa lokasi sistem)',
          addressFrom: item.addressFrom,
          expDate: item.expDate,
          batchNo: item.batchNo,
          notes: item.inventoryId
            ? `No. transfer ${transfer.transferCode} | Transfer ke ${transfer.toLocationId} | Token: ${transfer.token}`
            : `No. transfer ${transfer.transferCode} | Transfer manual ke ${transfer.toLocationId} | Token: ${transfer.token}`,
          warehouse: transfer.fromLocationId ?? '',
          chamberId: transfer.fromChamberId,
          createdBy: userId,
          // Pemilik transaksi OUT = pemilik item (snapshot saat draft). Null
          // = trigger DB mengisi pemilik default.
          ownerId: item.ownerId ?? undefined,
        });
      }

      // Rekalkulasi statistik pallet_slots untuk slot asal yang tersentuh.
      for (const slotId of Array.from(touchedSlotIds)) {
        const invRows = await tx
          .select({ qty: inventory.qty })
          .from(inventory)
          .where(eq(inventory.slotId, slotId));
        const itemCount = invRows.length;
        const totalQty = invRows.reduce((sum, r) => sum + (r.qty || 0), 0);
        await tx
          .update(palletSlots)
          .set({ itemCount, totalQty, isOccupied: itemCount > 0 })
          .where(eq(palletSlots.id, slotId));
      }

      const tokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const [result] = await tx
        .update(warehouseTransfers)
        .set({
          status: 'in_transit',
          confirmedBy: userId,
          confirmedAt: new Date(),
          tokenExpiresAt,
        })
        .where(eq(warehouseTransfers.id, transfer_id))
        .returning();

      return result;
    });

    return NextResponse.json(toSnake(updated));
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Transfer tidak ditemukan' }, { status: 404 });
    }
    if (msg.startsWith('ALREADY_PROCESSED:')) {
      const status = msg.split(':')[1];
      return NextResponse.json(
        { error: `Transfer ini sudah berstatus "${status}", tidak bisa diproses ulang.` },
        { status: 409 },
      );
    }
    if (msg.startsWith('INSUFFICIENT_STOCK:')) {
      return NextResponse.json({ error: msg.replace('INSUFFICIENT_STOCK:', '') }, { status: 400 });
    }
    // FIX: sama seperti confirm-in — e.message mentah dari error Drizzle
    // cuma dump teks query, bukan pesan asli Postgres (ada di e.cause).
    return dbErrorResponse(e);
  }
}
