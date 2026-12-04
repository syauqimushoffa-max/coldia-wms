import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { deliveryOrders, deliveryOrderItems, owners } from '@/lib/db/schema';
import { checkOwnerAllowedAtChamber } from '@/lib/locationOwners';
import {
  eq,
  and,
  desc,
  inArray,
  ilike,
  or,
  count as drizzleCount,
  getTableColumns,
} from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';

const doWithOwner = {
  ...getTableColumns(deliveryOrders),
  ownerCode: owners.code,
  ownerName: owners.name,
};

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  const status = searchParams.get('status');
  const chamberId = searchParams.get('chamber_id');
  const search = searchParams.get('search');
  const countOnly = searchParams.get('count_only');
  const hasPagination = searchParams.has('limit') || searchParams.has('offset');
  const limit = parseInt(searchParams.get('limit') ?? '200', 10);
  const offset = parseInt(searchParams.get('offset') ?? '0', 10);

  if (id) {
    const [row] = await db
      .select(doWithOwner)
      .from(deliveryOrders)
      .leftJoin(owners, eq(deliveryOrders.ownerId, owners.id))
      .where(eq(deliveryOrders.id, id));
    const items = await db.select().from(deliveryOrderItems).where(eq(deliveryOrderItems.doId, id));
    return NextResponse.json(toSnake({ ...row, items }));
  }

  const conditions = [];
  if (status) {
    const statuses = status.split(',');
    conditions.push(inArray(deliveryOrders.status, statuses));
  }
  if (chamberId) conditions.push(eq(deliveryOrders.chamberId, chamberId));
  if (search?.trim()) {
    const query = `%${search.trim()}%`;
    conditions.push(
      or(
        ilike(deliveryOrders.doNumber, query),
        ilike(deliveryOrders.recipient, query),
        ilike(deliveryOrders.notes, query),
      )!,
    );
  }

  if (countOnly === 'true') {
    const [{ total }] = await db
      .select({ total: drizzleCount() })
      .from(deliveryOrders)
      .where(conditions.length > 0 ? and(...conditions) : undefined);
    return NextResponse.json({ count: total });
  }

  const query = db
    .select(doWithOwner)
    .from(deliveryOrders)
    .leftJoin(owners, eq(deliveryOrders.ownerId, owners.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(deliveryOrders.createdAt));
  const rows = hasPagination
    ? await query.limit(Math.max(1, limit)).offset(Math.max(0, offset))
    : await query;

  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  if (body.owner_id) {
    const [ownerRow] = await db
      .select({ isActive: owners.isActive })
      .from(owners)
      .where(eq(owners.id, body.owner_id));
    if (!ownerRow?.isActive) {
      return NextResponse.json({ error: 'Pemilik barang tidak valid atau nonaktif' }, { status: 400 });
    }
    const locMsg = await checkOwnerAllowedAtChamber(db, body.owner_id, body.chamber_id);
    if (locMsg) return NextResponse.json({ error: locMsg }, { status: 400 });
  }
  try {
    const [row] = await db.insert(deliveryOrders).values(toCamel(body)).returning();
    return NextResponse.json(toSnake(row));
  } catch (err: any) {
    if (err?.code === '23505') {
      return NextResponse.json(
        { error: 'duplicate key: do_number sudah dipakai', code: '23505' },
        { status: 409 },
      );
    }
    throw err;
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, ...data } = await req.json();

  // Pemilik DO tidak boleh diganti setelah ada item, supaya stok pemilik lain
  // tidak ikut terambil dalam satu surat perintah.
  if (data.owner_id) {
    const [current] = await db
      .select({ ownerId: deliveryOrders.ownerId })
      .from(deliveryOrders)
      .where(eq(deliveryOrders.id, id));
    if (current && current.ownerId !== data.owner_id) {
      const existing = await db
        .select({ id: deliveryOrderItems.id })
        .from(deliveryOrderItems)
        .where(eq(deliveryOrderItems.doId, id))
        .limit(1);
      if (existing.length > 0) {
        return NextResponse.json(
          { error: 'Pemilik DO tidak bisa diubah karena sudah memiliki item' },
          { status: 400 },
        );
      }
    }
  }

  const [row] = await db
    .update(deliveryOrders)
    .set(toCamel(data))
    .where(eq(deliveryOrders.id, id))
    .returning();
  return NextResponse.json(toSnake(row));
}
