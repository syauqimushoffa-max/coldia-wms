import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  inventory,
  categories,
  products,
  palletSlots,
  profiles,
  transactions,
  owners,
} from '@/lib/db/schema';
import { eq, and, ilike, or, sql, asc, desc, inArray, isNotNull, gt, gte } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberId = searchParams.get('chamber_id');
  const chamberIds = searchParams.get('chamber_ids'); // comma-separated
  const search = searchParams.get('search');
  const status = searchParams.get('product_status') ?? searchParams.get('status');
  const limit = parseInt(searchParams.get('limit') ?? '100');
  const offset = parseInt(searchParams.get('offset') ?? '0');
  // qty_gt: strict greater-than (mis. qty_gt=0 -> qty > 0)
  // min_qty: inclusive minimum (mis. min_qty=1 -> qty >= 1, item dengan qty
  // persis 1 tetap ikut). Keduanya dipisah supaya semantiknya sesuai nama
  // masing-masing param dan tidak saling menimpa perilaku pemanggil lain.
  const qtyGt = searchParams.get('qty_gt');
  const minQty = searchParams.get('min_qty');
  const hasQtyFilter = qtyGt || minQty;

  const serialNo = searchParams.get('serial_no');
  const slotId = searchParams.get('slot_id');
  const addressRack = searchParams.get('address_rack'); // prefix filter by rack, e.g. "R01"
  const ownerId = searchParams.get('owner_id');
  const id = searchParams.get('id');
  const ids = searchParams.get('ids'); // comma-separated

  const includeZeroQty = searchParams.get('include_zero') === 'true';
  const includeRecommendation = searchParams.get('include_recommendation') === 'true';

  const conditions = [];
  if (id) {
    conditions.push(eq(inventory.id, id));
  } else if (ids) {
    const idList = ids
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (idList.length === 1) {
      conditions.push(eq(inventory.id, idList[0]));
    } else if (idList.length > 1) {
      conditions.push(inArray(inventory.id, idList));
    }
  }
  if (chamberIds) {
    const ids = chamberIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 1) {
      conditions.push(eq(inventory.chamberId, ids[0]));
    } else if (ids.length > 1) {
      conditions.push(inArray(inventory.chamberId, ids));
    }
  } else if (chamberId) {
    conditions.push(eq(inventory.chamberId, chamberId));
  }
  if (ownerId) conditions.push(eq(inventory.ownerId, ownerId));
  if (serialNo) conditions.push(eq(inventory.serialNo, serialNo));
  if (slotId) conditions.push(eq(inventory.slotId, slotId));
  if (addressRack) conditions.push(ilike(inventory.address, `${addressRack}%`));
  if (status) conditions.push(eq(inventory.productStatus, status));
  if (qtyGt) conditions.push(sql`${inventory.qty} > ${parseInt(qtyGt)}`);
  if (minQty) conditions.push(sql`${inventory.qty} >= ${parseInt(minQty)}`);

  if (!id && !ids && !hasQtyFilter && !includeZeroQty && !serialNo) {
    if (search) {
      conditions.push(
        or(gt(inventory.qty, 0), sql`lower(${inventory.serialNo}) = lower(${search})`),
      );
    } else {
      conditions.push(gt(inventory.qty, 0));
    }
  }
  if (search) {
    conditions.push(
      or(
        ilike(inventory.serialNo, `%${search}%`),
        ilike(inventory.productName, `%${search}%`),
        ilike(inventory.address, `%${search}%`),
        ilike(products.sku, `%${search}%`),
        ilike(products.barcode, `%${search}%`),
      ),
    );
  }

  const query = db
    .select({
      id: inventory.id,
      serialNo: inventory.serialNo,
      slotId: inventory.slotId,
      address: inventory.address,
      addressSort: inventory.addressSort,
      productId: inventory.productId,
      categoryId: inventory.categoryId,
      productName: inventory.productName,
      qty: inventory.qty,
      unit: inventory.unit,
      expDate: inventory.expDate,
      batchNo: inventory.batchNo,
      notes: inventory.notes,
      warehouse: inventory.warehouse,
      chamberId: inventory.chamberId,
      reservedQty: inventory.reservedQty,
      productStatus: inventory.productStatus,
      statusReason: inventory.statusReason,
      createdBy: inventory.createdBy,
      ownerId: inventory.ownerId,
      ownerCode: owners.code,
      ownerName: owners.name,
      ownerColor: owners.color,
      createdByName: profiles.fullName,
      createdAt: inventory.createdAt,
      updatedAt: inventory.updatedAt,
      categoryName: categories.name,
      categoryColor: categories.color,
      sku: products.sku,
      barcode: products.barcode,
      isiPerCarton: products.isiPerCarton,
      beratPerCarton: products.beratPerCarton,
      rackNumber: palletSlots.rackNumber,
      plong: palletSlots.plong,
      level: palletSlots.level,
      sub: palletSlots.sub,
      ...(includeRecommendation
        ? {
            recommendationProductKey: sql<string>`COALESCE(NULLIF(lower(trim(${products.sku})), ''), lower(trim(${inventory.productName})))`,
          }
        : {}),
    })
    .from(inventory)
    .leftJoin(categories, eq(inventory.categoryId, categories.id))
    .leftJoin(products, eq(inventory.productId, products.id))
    .leftJoin(palletSlots, eq(inventory.slotId, palletSlots.id))
    .leftJoin(profiles, eq(inventory.createdBy, profiles.id))
    .leftJoin(owners, eq(inventory.ownerId, owners.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .limit(limit)
    .offset(offset)
    .orderBy(desc(inventory.createdAt));

  const rows = await query;

  if (!includeRecommendation || rows.length === 0) {
    return NextResponse.json(toSnake(rows));
  }

  const recommendationKeys = Array.from(
    new Set(
      rows
        .map((row) => (row as any).recommendationProductKey)
        .filter((key): key is string => Boolean(key)),
    ),
  );
  const inventoryKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${products.sku})), ''), lower(trim(${inventory.productName})))`;
  const salesKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${transactions.sku})), ''), lower(trim(${transactions.productName})))`;
  const sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [stockTotals, salesTotals] = await Promise.all([
    db
      .select({
        productKey: inventoryKeyExpr,
        totalQty: sql<number>`COALESCE(SUM(${inventory.qty}), 0)`,
      })
      .from(inventory)
      .leftJoin(products, eq(inventory.productId, products.id))
      .where(inArray(inventoryKeyExpr, recommendationKeys))
      .groupBy(inventoryKeyExpr),
    db
      .select({
        productKey: salesKeyExpr,
        totalQty: sql<number>`COALESCE(SUM(${transactions.qty}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.type, 'OUT'),
          gte(transactions.createdAt, sinceDate),
          inArray(salesKeyExpr, recommendationKeys),
        ),
      )
      .groupBy(salesKeyExpr),
  ]);

  const stockMap = new Map(stockTotals.map((row) => [row.productKey, Number(row.totalQty) || 0]));
  const salesMap = new Map(salesTotals.map((row) => [row.productKey, Number(row.totalQty) || 0]));
  const enrichedRows = rows.map((row) => {
    const recommendationProductKey = (row as any).recommendationProductKey as string;
    const totalProductQty = stockMap.get(recommendationProductKey) ?? 0;
    const averageDailySales = (salesMap.get(recommendationProductKey) ?? 0) / 30;
    const availableQty = Math.max(0, Number(row.qty) - Number(row.reservedQty ?? 0));
    return {
      ...row,
      recommendationAvgDailySales: Number(averageDailySales.toFixed(2)),
      recommendationTotalProductQty: totalProductQty,
      recommendationStockPercentage:
        totalProductQty > 0 ? Number(((availableQty / totalProductQty) * 100).toFixed(1)) : 0,
      recommendationQtyDistance: Number(Math.abs(availableQty - averageDailySales).toFixed(2)),
    };
  });

  return NextResponse.json(toSnake(enrichedRows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  try {
    const [row] = await db.insert(inventory).values(toCamel(body)).returning();
    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, ...data } = await req.json();
  // Pemilik hanya boleh diubah lewat /api/inventory/owner (ada guard role, cek DO
  // aktif, dan jejak audit).
  if ('owner_id' in data || 'ownerId' in data) {
    return NextResponse.json(
      { error: 'Pemilik barang diubah lewat fitur Ubah Pemilik' },
      { status: 400 },
    );
  }
  try {
    const [row] = await db
      .update(inventory)
      .set({ ...toCamel(data), updatedAt: new Date() })
      .where(eq(inventory.id, id))
      .returning();
    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await req.json();

  try {
    const [row] = await db
      .select({ slotId: inventory.slotId })
      .from(inventory)
      .where(eq(inventory.id, id));

    await db.delete(inventory).where(eq(inventory.id, id));

    if (row?.slotId) {
      const invRows = await db
        .select({ qty: inventory.qty })
        .from(inventory)
        .where(eq(inventory.slotId, row.slotId));
      const itemCount = invRows.length;
      const totalQty = invRows.reduce((sum, r) => sum + (r.qty || 0), 0);
      await db
        .update(palletSlots)
        .set({ itemCount, totalQty, isOccupied: itemCount > 0 })
        .where(eq(palletSlots.id, row.slotId));
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
