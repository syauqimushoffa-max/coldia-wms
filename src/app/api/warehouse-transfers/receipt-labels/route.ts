import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { warehouseTransfers, transactions, inventory, owners } from '@/lib/db/schema';
import { eq, and, ilike, inArray } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';

// ── Cetak ulang label barang hasil penerimaan pindah gudang. Dipakai kalau
// printer error/macet saat cetak pertama dan operator perlu cetak ulang dari
// Riwayat Penerimaan tanpa harus menerima ulang transfer-nya.
//
// Sumber data: tabel `transactions` (type IN), BUKAN `warehouse_transfer_items`
// — karena warehouse_transfer_items.new_inventory_id hanya menyimpan SATU
// inventory id per baris item (inventory pertama yang dibuat), sedangkan 1
// item transfer bisa dipecah ke beberapa palet/alamat sekaligus saat
// diterima. Tabel transactions justru punya 1 baris per palet/alamat yang
// benar-benar dibuat saat confirm-in (lihat confirm-in/route.ts), jadi lebih
// akurat untuk merekonstruksi persis label apa saja yang tadinya dicetak. ──
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerLocationId = (session.user as any).locationId as string | null;
  const callerRole = (session.user as any).role as string | null;

  const { searchParams } = new URL(req.url);
  const transferId = searchParams.get('transfer_id');
  if (!transferId) return NextResponse.json({ error: 'transfer_id required' }, { status: 400 });

  const [transfer] = await db
    .select()
    .from(warehouseTransfers)
    .where(eq(warehouseTransfers.id, transferId));

  if (!transfer) return NextResponse.json({ error: 'Transfer tidak ditemukan' }, { status: 404 });

  // Label hasil terima hanya relevan & boleh dilihat kalau transfer memang
  // sudah berstatus "received" — kalau belum diterima, belum ada apa-apa
  // untuk dicetak ulang. Ini pengaman sisi server, bukan cuma sisi UI.
  if (transfer.status !== 'received') {
    return NextResponse.json({ error: 'Transfer ini belum diterima' }, { status: 400 });
  }

  // Gudang PENERIMA (tujuan), atau admin/superadmin, yang boleh cetak ulang
  // label — sama seperti label ini pertama kali tercetak di sisi penerima.
  const isDestination = !!callerLocationId && callerLocationId === transfer.toLocationId;
  const isPrivileged = callerRole === 'admin' || callerRole === 'superadmin';
  if (!isDestination && !isPrivileged) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.type, 'IN'),
        ilike(transactions.notes, `%No. transfer ${transfer.transferCode}%`),
      ),
    );

  if (rows.length === 0) return NextResponse.json([]);

  // Ambil status produk (release/hold/damage) terkini dari inventory terkait
  // — transactions tidak menyimpan kolom status sendiri.
  const invIds = Array.from(
    new Set(rows.map((r) => r.inventoryId).filter((v): v is string => !!v)),
  );
  const invRows = invIds.length
    ? await db
        .select({ id: inventory.id, productStatus: inventory.productStatus })
        .from(inventory)
        .where(inArray(inventory.id, invIds))
    : [];
  const statusById = new Map(invRows.map((r) => [r.id, r.productStatus ?? 'release']));

  // Kode pemilik per baris transaksi, dicetak di label.
  const ownerIds = Array.from(
    new Set(rows.map((r) => r.ownerId).filter((v): v is string => !!v)),
  );
  const ownerRows = ownerIds.length
    ? await db
        .select({ id: owners.id, code: owners.code })
        .from(owners)
        .where(inArray(owners.id, ownerIds))
    : [];
  const ownerCodeById = new Map(ownerRows.map((o) => [o.id, o.code]));

  const labels = rows.map((r) => ({
    serialNo: r.serialNo ?? '',
    address: r.addressTo ?? r.address ?? '',
    qty: r.qty ?? 0,
    chamberToId: r.chamberId,
    productName: r.productName,
    sku: r.sku,
    unit: r.unit,
    expDate: r.expDate,
    batchNo: r.batchNo,
    categoryId: r.categoryId,
    status: r.inventoryId ? (statusById.get(r.inventoryId) ?? 'release') : 'release',
    ownerCode: r.ownerId ? (ownerCodeById.get(r.ownerId) ?? null) : null,
  }));

  return NextResponse.json(toSnake(labels));
}
