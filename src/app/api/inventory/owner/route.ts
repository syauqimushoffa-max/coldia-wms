import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { dbErrorResponse } from '@/lib/db/errors';
import { checkOwnerAllowedAtChamber } from '@/lib/locationOwners';
import {
  deliveryOrderItems,
  deliveryOrders,
  inventory,
  owners,
  products,
  transactions,
} from '@/lib/db/schema';

const ownerChangeNote = (from: string | null, to: string, reason: string) =>
  `Pemilik ${from ?? '?'} → ${to}: ${reason}`;

// PATCH /api/inventory/owner
// Body: { ids: string[] | id: string, owner_id: string, reason: string }
//
// Mengubah pemilik barang pada baris inventory (koreksi salah pilih pemilik saat
// barang masuk). Hanya admin ke atas. Semua baris diproses dalam satu transaksi
// dan tiap perubahan dicatat sebagai transaksi ADJ (qty tidak berubah) supaya
// ada jejak audit: siapa, kapan, dari pemilik mana ke pemilik mana, dan alasannya.
export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as { role?: string }).role;
  if (!role || role === 'operator') {
    return NextResponse.json(
      { error: 'Hanya admin atau superadmin yang boleh mengubah pemilik barang' },
      { status: 403 },
    );
  }
  const userId = (session.user as { id?: string }).id ?? null;

  const body = await req.json();
  const ids: string[] = Array.from(
    new Set<string>((Array.isArray(body.ids) ? body.ids : body.id ? [body.id] : []).filter(Boolean)),
  );
  const newOwnerId: string | undefined = body.owner_id;
  const reason = String(body.reason ?? '').trim();

  if (ids.length === 0) return NextResponse.json({ error: 'id barang wajib diisi' }, { status: 400 });
  if (!newOwnerId) return NextResponse.json({ error: 'Pemilik baru wajib dipilih' }, { status: 400 });
  if (reason.length < 3) {
    return NextResponse.json({ error: 'Alasan perubahan wajib diisi' }, { status: 400 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const [newOwner] = await tx.select().from(owners).where(eq(owners.id, newOwnerId));
      if (!newOwner || !newOwner.isActive) throw new Error('VALIDATION:Pemilik baru tidak valid atau nonaktif');

      const rows = await tx
        .select({
          id: inventory.id,
          serialNo: inventory.serialNo,
          productName: inventory.productName,
          sku: products.sku,
          batchNo: inventory.batchNo,
          categoryId: inventory.categoryId,
          qty: inventory.qty,
          unit: inventory.unit,
          address: inventory.address,
          warehouse: inventory.warehouse,
          chamberId: inventory.chamberId,
          reservedQty: inventory.reservedQty,
          ownerId: inventory.ownerId,
          ownerCode: owners.code,
        })
        .from(inventory)
        .leftJoin(owners, eq(inventory.ownerId, owners.id))
        .leftJoin(products, eq(inventory.productId, products.id))
        .where(inArray(inventory.id, ids));
      if (rows.length !== ids.length) throw new Error('VALIDATION:Sebagian barang tidak ditemukan');

      for (const r of rows) {
        const locMsg = await checkOwnerAllowedAtChamber(tx, newOwnerId, r.chamberId);
        if (locMsg) throw new Error(`VALIDATION:${r.serialNo}: ${locMsg}`);
        if (r.ownerId === newOwnerId) {
          throw new Error(`VALIDATION:${r.serialNo} sudah milik ${newOwner.code}`);
        }
        if ((r.reservedQty ?? 0) > 0) {
          throw new Error(
            `VALIDATION:${r.serialNo} sedang direservasi untuk DO (${r.reservedQty}). Batalkan atau selesaikan DO-nya dulu.`,
          );
        }
      }

      // Barang yang masih ada di DO aktif (belum dieksekusi/dibatalkan) tidak boleh
      // berganti pemilik: DO terikat ke satu pemilik.
      const activeDo = await tx
        .select({ doNumber: deliveryOrders.doNumber, serialNo: deliveryOrderItems.serialNo })
        .from(deliveryOrderItems)
        .innerJoin(deliveryOrders, eq(deliveryOrderItems.doId, deliveryOrders.id))
        .where(
          and(
            inArray(deliveryOrderItems.inventoryId, ids),
            notInArray(deliveryOrders.status, ['executed', 'cancelled']),
          ),
        )
        .limit(1);
      if (activeDo.length > 0) {
        throw new Error(
          `VALIDATION:${activeDo[0].serialNo ?? 'Barang'} masih ada di DO ${activeDo[0].doNumber} yang belum selesai. Hapus dari DO tersebut dulu.`,
        );
      }

      const now = new Date();
      await tx
        .update(inventory)
        .set({ ownerId: newOwnerId, updatedAt: now })
        .where(inArray(inventory.id, ids));

      await tx.insert(transactions).values(
        rows.map((r) => ({
          type: 'ADJ',
          serialNo: r.serialNo,
          inventoryId: r.id,
          productName: r.productName,
          // SKU ada di master produk (inventory tidak punya kolom sku); tanpa ini
          // kolom SKU di Riwayat Adjustment kosong.
          sku: r.sku,
          batchNo: r.batchNo,
          categoryId: r.categoryId,
          qty: r.qty,
          unit: r.unit,
          address: r.address,
          qtyBefore: r.qty,
          qtyAfter: r.qty,
          adjType: 'Ganti Pemilik',
          reason: ownerChangeNote(r.ownerCode, newOwner.code, reason),
          // Riwayat Adjustment menampilkan kolom notes (Keterangan), bukan reason.
          notes: ownerChangeNote(r.ownerCode, newOwner.code, reason),
          warehouse: r.warehouse,
          chamberId: r.chamberId,
          ownerId: newOwnerId,
          createdBy: userId,
        })),
      );

      return { updated: rows.length, owner_id: newOwner.id, owner_code: newOwner.code, owner_name: newOwner.name, owner_color: newOwner.color };
    });

    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: msg.replace('VALIDATION:', '') }, { status: 400 });
    }
    return dbErrorResponse(err);
  }
}
