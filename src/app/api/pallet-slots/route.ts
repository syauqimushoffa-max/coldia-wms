import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { palletSlots, inventory, categories, products, profiles, owners } from '@/lib/db/schema';
import { eq, and, sql, asc, gt } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberId = searchParams.get('chamber_id');
  const withInventory = searchParams.get('with_inventory');
  const distinct = searchParams.get('distinct');

  if (distinct === 'rack_number' && chamberId) {
    const rows = await db
      .selectDistinct({ rackNumber: palletSlots.rackNumber })
      .from(palletSlots)
      .where(eq(palletSlots.chamberId, chamberId))
      .orderBy(asc(palletSlots.rackNumber));
    return NextResponse.json(toSnake(rows));
  }

  if (withInventory && chamberId) {
    const rows = await db
      .select({
        id: palletSlots.id,
        rackNumber: palletSlots.rackNumber,
        plong: palletSlots.plong,
        level: palletSlots.level,
        sub: palletSlots.sub,
        address: palletSlots.address,
        isOccupied: palletSlots.isOccupied,
        itemCount: palletSlots.itemCount,
        totalQty: palletSlots.totalQty,
        chamberId: palletSlots.chamberId,
        zone: palletSlots.zone,
        serialNo: inventory.serialNo,
        productName: inventory.productName,
        qty: inventory.qty,
        unit: inventory.unit,
        expDate: inventory.expDate,
        categoryName: categories.name,
        categoryColor: categories.color,
        sku: products.sku,
        createdByName: profiles.fullName,
        productStatus: inventory.productStatus,
        ownerCode: owners.code,
        ownerName: owners.name,
      })
      .from(palletSlots)
      .leftJoin(inventory, and(eq(palletSlots.id, inventory.slotId), gt(inventory.qty, 0)))
      .leftJoin(categories, eq(inventory.categoryId, categories.id))
      .leftJoin(products, eq(inventory.productId, products.id))
      .leftJoin(profiles, eq(inventory.createdBy, profiles.id))
      .leftJoin(owners, eq(inventory.ownerId, owners.id))
      .where(eq(palletSlots.chamberId, chamberId))
      // FIX: urutan berdasarkan address_sort (urutan fisik rak) — sebelumnya
      // tanpa ORDER BY, Postgres bisa mengembalikan baris pallet_slots dalam
      // urutan sembarang. Lihat drizzle-manual/add_address_sort.sql.
      .orderBy(asc(palletSlots.addressSort));
    return NextResponse.json(toSnake(rows));
  }

  const conditions = [];
  if (chamberId) conditions.push(eq(palletSlots.chamberId, chamberId));

  const rows = await db
    .select()
    .from(palletSlots)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    // FIX: sama seperti query with_inventory di atas — urutkan berdasarkan
    // urutan fisik rak supaya rekomendasi slot kosong (dipakai recommendSlots
    // di halaman terima transfer) berurutan & konsisten dengan layout.
    .orderBy(asc(palletSlots.addressSort));

  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const rows = Array.isArray(body) ? body : [body];
  const inserted = await db.insert(palletSlots).values(toCamel(rows)).returning();
  return NextResponse.json(toSnake(inserted));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, ...data } = await req.json();
  try {
    await db.update(palletSlots).set(toCamel(data)).where(eq(palletSlots.id, id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await req.json();
  await db.delete(palletSlots).where(eq(palletSlots.id, id));
  return NextResponse.json({ success: true });
}
