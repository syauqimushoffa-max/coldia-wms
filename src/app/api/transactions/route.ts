import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { transactions, owners } from '@/lib/db/schema';
import {
  eq,
  and,
  desc,
  gte,
  lte,
  inArray,
  ilike,
  or,
  sql,
  isNotNull,
  getTableColumns,
  count as drizzleCount,
} from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberId = searchParams.get('chamber_id');
  const chamberIds = searchParams.get('chamber_ids'); // comma-separated
  const type = searchParams.get('type');
  const types = searchParams.get('types'); // comma-separated, e.g. "IN,OUT,MOVE"
  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');
  const lteCreatedAt = searchParams.get('lte_created_at');
  const productNameLike = searchParams.get('product_name_like');
  const address = searchParams.get('address');
  const warehouseLike = searchParams.get('warehouse_like');
  const search = searchParams.get('search'); // OR across product_name, serial_no, do_number, recipient
  const ownerId = searchParams.get('owner_id');
  const salesOnly = searchParams.get('sales_only') === 'true';
  const countOnly = searchParams.get('count_only');
  const limit = parseInt(searchParams.get('limit') ?? '200');
  const offset = parseInt(searchParams.get('offset') ?? '0');

  const conditions = [];
  if (chamberIds) {
    const ids = chamberIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 1) conditions.push(eq(transactions.chamberId, ids[0]));
    else if (ids.length > 1) conditions.push(inArray(transactions.chamberId, ids));
  } else if (chamberId) {
    conditions.push(eq(transactions.chamberId, chamberId));
  }
  if (types) {
    const typeList = types
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (typeList.length === 1) conditions.push(eq(transactions.type, typeList[0]));
    else if (typeList.length > 1) conditions.push(inArray(transactions.type, typeList));
  } else if (type) {
    conditions.push(eq(transactions.type, type));
  }
  if (dateFrom)
    conditions.push(gte(transactions.createdAt, new Date(`${dateFrom}T00:00:00+07:00`)));
  if (dateTo)
    conditions.push(lte(transactions.createdAt, new Date(`${dateTo}T23:59:59.999+07:00`)));
  if (lteCreatedAt) conditions.push(lte(transactions.createdAt, new Date(lteCreatedAt)));
  if (productNameLike) conditions.push(ilike(transactions.productName, `%${productNameLike}%`));
  if (address) conditions.push(ilike(transactions.address, `%${address}%`));
  if (warehouseLike) conditions.push(ilike(transactions.warehouse, `%${warehouseLike}%`));
  if (ownerId) conditions.push(eq(transactions.ownerId, ownerId));
  if (salesOnly) conditions.push(isNotNull(transactions.doNumber));
  if (search) {
    conditions.push(
      or(
        ilike(transactions.productName, `%${search}%`),
        ilike(transactions.serialNo, `%${search}%`),
        ilike(transactions.doNumber, `%${search}%`),
        ilike(transactions.recipient, `%${search}%`),
      )!,
    );
  }

  try {
    if (countOnly === 'true') {
      const [{ total }] = await db
        .select({ total: drizzleCount() })
        .from(transactions)
        .where(conditions.length > 0 ? and(...conditions) : undefined);
      return NextResponse.json({ count: total });
    }

    const rows = await db
      .select({ ...getTableColumns(transactions), ownerCode: owners.code })
      .from(transactions)
      .leftJoin(owners, eq(transactions.ownerId, owners.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(offset);

    return NextResponse.json(toSnake(rows));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  try {
    const [row] = await db.insert(transactions).values(toCamel(body)).returning();
    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}
