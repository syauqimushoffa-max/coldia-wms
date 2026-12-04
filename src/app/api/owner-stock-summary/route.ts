import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { chambers, inventory, locations, owners, products } from '@/lib/db/schema';

export const dynamic = 'force-dynamic';

// GET /api/owner-stock-summary
// Rekap stok saat ini per pemilik barang, per lokasi, per satuan: jumlah palet
// (baris inventory), jumlah SKU berbeda, dan total qty. Satuan tidak
// dijumlahkan lintas satuan supaya angkanya tidak menyesatkan.
// Akses sama dengan Stok Semua Lokasi (hanya superadmin).
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = (session.user as { role?: string }).role;
  if (role !== 'superadmin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const allLocations = await db
    .select({ id: locations.id, code: locations.code, name: locations.name })
    .from(locations);
  const visibleIds = allLocations
    .filter((l) => !`${l.code} ${l.name}`.toLowerCase().includes('developer'))
    .map((l) => l.id);
  if (visibleIds.length === 0) return NextResponse.json([]);

  const skuKey = sql<string>`COALESCE(NULLIF(lower(trim(${products.sku})), ''), lower(trim(${inventory.productName})))`;

  const rows = await db
    .select({
      ownerId: owners.id,
      ownerCode: owners.code,
      ownerName: owners.name,
      locationId: locations.id,
      locationName: locations.name,
      unit: inventory.unit,
      palletCount: sql<number>`COUNT(*)::int`,
      skuCount: sql<number>`COUNT(DISTINCT ${skuKey})::int`,
      totalQty: sql<number>`COALESCE(SUM(${inventory.qty}), 0)::int`,
    })
    .from(inventory)
    .innerJoin(owners, eq(inventory.ownerId, owners.id))
    .innerJoin(chambers, eq(inventory.chamberId, chambers.id))
    .innerJoin(locations, eq(chambers.locationId, locations.id))
    .leftJoin(products, eq(inventory.productId, products.id))
    .where(and(gt(inventory.qty, 0), inArray(locations.id, visibleIds)))
    .groupBy(owners.id, owners.code, owners.name, locations.id, locations.name, inventory.unit)
    .orderBy(asc(owners.code), asc(locations.name), asc(inventory.unit));

  return NextResponse.json(
    rows.map((r) => ({
      owner_id: r.ownerId,
      owner_code: r.ownerCode,
      owner_name: r.ownerName,
      location_id: r.locationId,
      location_name: r.locationName,
      unit: r.unit,
      pallet_count: r.palletCount,
      sku_count: r.skuCount,
      total_qty: r.totalQty,
    })),
  );
}
