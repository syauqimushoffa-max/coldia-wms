import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { warehouseTransfers, warehouseTransferItems, locations } from '@/lib/db/schema';
import { eq, and, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

// ── GET /api/mps/in-transit ───────────────────────────────────────────
// Rincian per-transfer dari nilai "In Transit" yang ditampilkan di tabel
// MPS (kolom Pindah Gudang / transfer_qty). Dipakai saat user klik nilai
// tsb untuk melihat transfer apa saja yang sedang membawa produk terkait
// menuju lokasi ini.
//
// Transfer dengan transfer_code yang sama digabung jadi satu baris dan
// qty-nya dijumlahkan (satu transfer bisa punya beberapa baris item untuk
// produk yang sama, misal beda palet/batch — tapi rincian yang ditampilkan
// ke user cukup di level transfer, bukan per baris item). Alamat, exp
// date, dan batch tidak relevan di level ini sehingga tidak diikutkan.
//
// Query params:
//   location_id   (wajib)  uuid lokasi tujuan (to_location_id)
//   owner_id      (opsional) filter pemilik, sama dengan /api/mps
//   product_key   (wajib)  key produk yang sama dengan yang dipakai /api/mps
//                          (COALESCE(sku, product_name) dinormalisasi)
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const locationId = searchParams.get('location_id');
  const productKey = searchParams.get('product_key');
  const ownerId = searchParams.get('owner_id');

  if (!locationId || !productKey) {
    return NextResponse.json({ error: 'location_id & product_key wajib diisi' }, { status: 400 });
  }

  // Key yang sama persis dengan transferKeyExpr di /api/mps supaya hasilnya
  // konsisten dengan angka transfer_qty yang ditampilkan di tabel.
  const transferKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${warehouseTransferItems.sku})), ''), lower(trim(${warehouseTransferItems.productName})))`;

  const fromLoc = alias(locations, 'from_loc');
  const toLoc = alias(locations, 'to_loc');

  try {
    const rows = await db
      .select({
        transferId: warehouseTransfers.id,
        transferCode: warehouseTransfers.transferCode,
        fromLocationName: fromLoc.name,
        toLocationName: toLoc.name,
        confirmedAt: warehouseTransfers.confirmedAt,
        fullTol: warehouseTransfers.fullTol,
        notes: warehouseTransfers.notes,
        unit: sql<string>`MAX(${warehouseTransferItems.unit})`,
        qtyTransfer: sql<number>`COALESCE(SUM(${warehouseTransferItems.qtyTransfer}), 0)`,
      })
      .from(warehouseTransferItems)
      .innerJoin(warehouseTransfers, eq(warehouseTransferItems.transferId, warehouseTransfers.id))
      .leftJoin(fromLoc, eq(warehouseTransfers.fromLocationId, fromLoc.id))
      .leftJoin(toLoc, eq(warehouseTransfers.toLocationId, toLoc.id))
      .where(
        and(
          eq(warehouseTransfers.toLocationId, locationId),
          eq(warehouseTransfers.status, 'in_transit'),
          eq(transferKeyExpr, productKey),
          ownerId ? eq(warehouseTransferItems.ownerId, ownerId) : undefined,
        ),
      )
      // Gabung per transfer_code — kalau ada beberapa baris item dengan
      // produk yang sama dalam satu transfer, jumlahkan qty-nya jadi satu
      // baris ringkasan per transfer.
      .groupBy(
        warehouseTransfers.id,
        warehouseTransfers.transferCode,
        fromLoc.name,
        toLoc.name,
        warehouseTransfers.confirmedAt,
        warehouseTransfers.fullTol,
        warehouseTransfers.notes,
      )
      // Yang berangkat lebih dulu ditampilkan lebih dulu.
      .orderBy(warehouseTransfers.confirmedAt);

    return NextResponse.json(toSnake(rows));
  } catch (err) {
    return dbErrorResponse(err);
  }
}
