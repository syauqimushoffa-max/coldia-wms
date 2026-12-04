import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireRole } from '@/lib/authz';
import { db } from '@/lib/db';
import { deliveryOrders, deliveryOrderItems, inventory, chambers } from '@/lib/db/schema';
import { eq, inArray, sql } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const auth = await requireRole(session, ['admin', 'supervisor', 'superadmin']);
  if (auth.error) return auth.error;

  const userId = (session.user as any).id;
  const { do_id } = await req.json();
  if (!do_id) {
    return NextResponse.json({ error: 'do_id required' }, { status: 400 });
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const [order] = await tx.select().from(deliveryOrders).where(eq(deliveryOrders.id, do_id));
      if (!order) throw new Error('NOT_FOUND');

      if (order.status !== 'validated') {
        throw new Error(`ALREADY_PROCESSED:${order.status}`);
      }

      const items = await tx
        .select()
        .from(deliveryOrderItems)
        .where(eq(deliveryOrderItems.doId, do_id));

      // Lapisan pengaman terakhir: pastikan semua stok yang akan keluar milik
      // pemilik DO ini (mis. item lama sebelum guard pemilik dipasang).
      const invIds = items.map((i) => i.inventoryId).filter((v): v is string => !!v);
      if (invIds.length > 0 && order.ownerId) {
        const invOwners = await tx
          .select({
            serialNo: inventory.serialNo,
            productName: inventory.productName,
            ownerId: inventory.ownerId,
          })
          .from(inventory)
          .where(inArray(inventory.id, invIds));
        const bad = invOwners.find((r) => r.ownerId !== order.ownerId);
        if (bad) {
          throw new Error(
            `VALIDATION:DO ${order.doNumber} berisi stok milik pemilik lain: ${bad.productName} (${bad.serialNo}). Hapus item tersebut dari DO.`,
          );
        }
      }

      // Kumpulkan semua barang yang gagal supaya pesan error bisa merinci
      // produk, serial, alamat, dan sebabnya sekaligus.
      const failures: string[] = [];
      const describe = (item: (typeof items)[number], reason: string) =>
        `${item.productName || item.serialNo || 'barang tanpa nama'} — Serial: ${
          item.serialNo || '-'
        } — Alamat: ${item.address || '-'} — perintah: ${item.qtyOrder ?? 0}, realisasi: ${
          item.qtyActual ?? 0
        } — ${reason}`;

      for (const item of items) {
        if (!item.inventoryId || !item.qtyActual || item.qtyActual <= 0) {
          if (item.isReserved && item.inventoryId) {
            await tx.execute(sql`SELECT public.release_inventory_reserve(
              ${item.inventoryId}::uuid,
              ${item.qtyOrder}::integer
            )`);
          }
          continue;
        }

        if (item.qtyActual > item.qtyOrder) {
          failures.push(describe(item, 'realisasi lebih banyak dari qty perintah'));
          continue;
        }

        if (item.qtyActual < item.qtyOrder && item.inventoryId) {
          await tx.execute(sql`SELECT public.release_inventory_reserve(
            ${item.inventoryId}::uuid,
            ${item.qtyOrder - item.qtyActual}::integer
          )`);
        }

        const r = await tx.execute(sql`SELECT public.process_outbound(
          ${item.inventoryId}::uuid,
          ${item.qtyActual}::integer,
          ${item.serialNo || ''}::text,
          ${item.productName || ''}::text,
          ${item.categoryId ?? null}::uuid,
          ${item.unit || ''}::text,
          ${item.address || ''}::text,
          ${order.recipient}::text,
          ${order.doNumber}::text,
          ${order.warehouse || ''}::text,
          ${item.sourceChamberIds ?? order.chamberId ?? null}::uuid,
          ${userId ?? null}::uuid,
          ${item.sku ?? null}::text,
          ${order.notes ?? null}::text
        ) AS result`);

        const outResult = (r.rows[0] as any)?.result;
        if (!outResult?.success) {
          failures.push(
            describe(item, outResult?.message || 'gagal memproses outbound (stok tidak mencukupi?)'),
          );
          continue;
        }

        if (item.isReserved && item.inventoryId) {
          await tx.execute(sql`SELECT public.release_inventory_reserve(
            ${item.inventoryId}::uuid,
            ${item.qtyOrder}::integer
          )`);
        }
      }

      if (failures.length > 0) {
        throw new Error(
          `VALIDATION:Gagal eksekusi DO — ${failures.length} barang bermasalah:\n` +
            failures.map((f, i) => `${i + 1}. ${f}`).join('\n'),
        );
      }

      const [result] = await tx
        .update(deliveryOrders)
        .set({ status: 'executed', executedBy: userId, executedAt: new Date() })
        .where(eq(deliveryOrders.id, do_id))
        .returning();

      return result;
    });

    return NextResponse.json(toSnake(updated));
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'FORBIDDEN_LOCATION') {
      return NextResponse.json({ error: 'Delivery order ini berada di luar lokasi Anda.' }, { status: 403 });
    }
    if (msg === 'NOT_FOUND') {
      return NextResponse.json({ error: 'DO tidak ditemukan' }, { status: 404 });
    }
    if (msg.startsWith('ALREADY_PROCESSED:')) {
      const status = msg.split(':')[1];
      return NextResponse.json(
        { error: `DO ini sudah berstatus "${status}", tidak bisa dieksekusi ulang.` },
        { status: 409 },
      );
    }
    if (msg.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: msg.replace('VALIDATION:', '') }, { status: 400 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
