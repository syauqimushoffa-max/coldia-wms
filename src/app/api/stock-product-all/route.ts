import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, eq, gt, inArray, asc } from 'drizzle-orm';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { buildConversionGraph, convertQty, isCartonLikeUnit } from '@/lib/unitConversion';
import { chambers, inventory, locations, products, unitConversions } from '@/lib/db/schema';
import type { UnitConversion } from '@/types';

export const dynamic = 'force-dynamic';

function normalizeUnit(unit: string | null | undefined): string {
  return (unit ?? '').trim().toLowerCase();
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = (session.user as { role?: string }).role;
  if (role !== 'superadmin' && role !== 'supervisor') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // owner_id opsional: kosong = stok semua pemilik dijumlahkan.
  const ownerId = new URL(req.url).searchParams.get('owner_id');

  const [allLocations, productRows, conversionRows] = await Promise.all([
    db
      .select({ id: locations.id, code: locations.code, name: locations.name })
      .from(locations)
      .orderBy(asc(locations.name)),
    db.select({ id: products.id, sku: products.sku }).from(products),
    db.select().from(unitConversions),
  ]);

  const visibleLocations = allLocations.filter(
    (location) => !`${location.code} ${location.name}`.toLowerCase().includes('developer'),
  );
  const visibleLocationIds = visibleLocations.map((location) => location.id);

  if (visibleLocationIds.length === 0) {
    return NextResponse.json({ locations: [], products: [] });
  }

  const stockRows = await db
    .select({
      locationId: locations.id,
      productId: inventory.productId,
      productName: inventory.productName,
      masterProductName: products.name,
      sku: products.sku,
      qty: inventory.qty,
      unit: inventory.unit,
    })
    .from(inventory)
    .innerJoin(chambers, eq(inventory.chamberId, chambers.id))
    .innerJoin(locations, eq(chambers.locationId, locations.id))
    .leftJoin(products, eq(inventory.productId, products.id))
    .where(
      and(
        gt(inventory.qty, 0),
        inArray(locations.id, visibleLocationIds),
        ownerId ? eq(inventory.ownerId, ownerId) : undefined,
      ),
    );

  const productIdsBySku = new Map<string, Set<string>>();
  for (const product of productRows) {
    const sku = normalizeUnit(product.sku);
    if (!sku) continue;
    const ids = productIdsBySku.get(sku) ?? new Set<string>();
    ids.add(product.id);
    productIdsBySku.set(sku, ids);
  }

  const graphCache = new Map<string, ReturnType<typeof buildConversionGraph>>();
  function getGraph(productId: string | null, sku: string | null) {
    const skuKey = normalizeUnit(sku);
    const relatedIds = new Set(productIdsBySku.get(skuKey) ?? []);
    if (productId) relatedIds.add(productId);
    const sortedRelatedIds = Array.from(relatedIds).sort();
    const targetId = productId ?? sortedRelatedIds[0] ?? '';
    const cacheKey = `${targetId}:${sortedRelatedIds.join(',')}`;
    const cached = graphCache.get(cacheKey);
    if (cached) return cached;

    const rows = conversionRows
      .filter((row) => row.productId === null || relatedIds.has(row.productId))
      .map((row) => ({
        id: row.id,
        product_id: row.productId,
        from_unit: normalizeUnit(row.fromUnit),
        to_unit: normalizeUnit(row.toUnit),
        factor: Number(row.factor),
        sort_order: row.sortOrder,
        created_by: row.createdBy,
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
      })) as UnitConversion[];

    const graph = buildConversionGraph(rows, targetId);
    graphCache.set(cacheKey, graph);
    return graph;
  }

  type MatrixProduct = {
    key: string;
    name: string;
    sku: string | null;
    cartons: Record<string, number>;
    unconverted: Record<string, Record<string, number>>;
  };

  const productMap = new Map<string, MatrixProduct>();
  for (const row of stockRows) {
    const sku = row.sku?.trim() || null;
    const name = row.masterProductName?.trim() || row.productName.trim();
    const key = sku
      ? `sku:${normalizeUnit(sku)}`
      : row.productId
        ? `product:${row.productId}`
        : `name:${normalizeUnit(name)}`;
    let product = productMap.get(key);
    if (!product) {
      product = { key, name, sku, cartons: {}, unconverted: {} };
      productMap.set(key, product);
    }

    const qty = Number(row.qty) || 0;
    if (isCartonLikeUnit(row.unit)) {
      product.cartons[row.locationId] = (product.cartons[row.locationId] ?? 0) + qty;
      continue;
    }

    const qtyInCartons = convertQty(
      getGraph(row.productId, sku),
      qty,
      normalizeUnit(row.unit),
      'karton',
    );
    if (qtyInCartons !== null) {
      product.cartons[row.locationId] = (product.cartons[row.locationId] ?? 0) + qtyInCartons;
      continue;
    }

    const unit = row.unit?.trim() || 'Satuan tidak diketahui';
    const byUnit = product.unconverted[row.locationId] ?? {};
    byUnit[unit] = (byUnit[unit] ?? 0) + qty;
    product.unconverted[row.locationId] = byUnit;
  }

  return NextResponse.json({
    locations: visibleLocations,
    products: Array.from(productMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'id')),
  });
}
