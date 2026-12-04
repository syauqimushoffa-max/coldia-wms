import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  inventory,
  products,
  categories,
  transactions,
  chambers,
  mpsWip,
  warehouseTransfers,
  warehouseTransferItems,
} from '@/lib/db/schema';
import { eq, and, or, ilike, sql, inArray, gte, isNotNull } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';

// ── GET /api/mps ──────────────────────────────────────────────────────
// Menghitung tabel MPS (Management Pre Schedule): estimasi produk akan
// habis, mencakup SEMUA chamber dalam 1 lokasi.
//
// Query params:
//   location_id   (wajib)  uuid lokasi
//   days          (opsional, default 30) jumlah hari window rata-rata penjualan
//   status        (opsional, default "release") release | hold | damage | all
//   category_id   (opsional) filter kategori
//   search        (opsional) filter sku / nama produk
//   only_critical (opsional) "true" untuk hanya menampilkan produk kritis
//   critical_days (opsional, default 14) ambang batas "kritis" dalam hari
//   owner_id      (opsional) filter pemilik barang. Kosong = semua pemilik
//                 dijumlahkan. Saat diisi, WIP manual (mps_wip) TIDAK ikut
//                 dihitung karena tidak punya pemilik.
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const locationId = searchParams.get('location_id');
  if (!locationId) return NextResponse.json({ error: 'location_id wajib diisi' }, { status: 400 });

  const days = Math.max(1, parseInt(searchParams.get('days') ?? '30'));
  const status = searchParams.get('status') ?? 'release';
  const categoryId = searchParams.get('category_id');
  const search = searchParams.get('search')?.trim();
  const ownerId = searchParams.get('owner_id');
  const onlyCritical = searchParams.get('only_critical') === 'true';
  const criticalDays = Math.max(0, parseInt(searchParams.get('critical_days') ?? '14'));

  // Semua chamber dalam lokasi ini — MPS mencakup seluruh chamber sekaligus.
  const chamberRows = await db
    .select({ id: chambers.id })
    .from(chambers)
    .where(eq(chambers.locationId, locationId));
  const chamberIds = chamberRows.map((c) => c.id);

  if (chamberIds.length === 0) {
    return NextResponse.json([]);
  }

  const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  // Key produk: pakai SKU kalau ada (case-insensitive), fallback ke nama
  // produk — supaya konsisten walau product_id null di data inventory lama.
  const stockKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${products.sku})), ''), lower(trim(${inventory.productName})))`;
  const salesKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${transactions.sku})), ''), lower(trim(${transactions.productName})))`;
  const transferKeyExpr = sql<string>`COALESCE(NULLIF(lower(trim(${warehouseTransferItems.sku})), ''), lower(trim(${warehouseTransferItems.productName})))`;

  // ── Agregasi stok saat ini (semua chamber dalam lokasi) ──────────────
  const stockConditions = [];
  stockConditions.push(inArray(inventory.chamberId, chamberIds));
  if (status !== 'all') stockConditions.push(eq(inventory.productStatus, status));
  if (categoryId) stockConditions.push(eq(inventory.categoryId, categoryId));
  if (ownerId) stockConditions.push(eq(inventory.ownerId, ownerId));
  if (search) {
    stockConditions.push(
      or(ilike(inventory.productName, `%${search}%`), ilike(products.sku, `%${search}%`)),
    );
  }

  const stockRows = await db
    .select({
      productKey: stockKeyExpr,
      productName: sql<string>`MAX(${inventory.productName})`,
      sku: sql<string>`MAX(COALESCE(${products.sku}, ''))`,
      categoryId: sql<string | null>`MAX(${inventory.categoryId}::text)`,
      categoryName: sql<string | null>`MAX(${categories.name})`,
      categoryColor: sql<string | null>`MAX(${categories.color})`,
      unit: sql<string>`MAX(${inventory.unit})`,
      stockQty: sql<number>`COALESCE(SUM(${inventory.qty}), 0)`,
      isiPerCarton: sql<number | null>`MAX(${products.isiPerCarton})`,
    })
    .from(inventory)
    .leftJoin(products, eq(inventory.productId, products.id))
    .leftJoin(categories, eq(inventory.categoryId, categories.id))
    .where(and(...stockConditions))
    .groupBy(stockKeyExpr);

  // ── Agregasi total keluar (OUT) dalam window hari terakhir ───────────
  const salesConditions = [];
  salesConditions.push(inArray(transactions.chamberId, chamberIds));
  salesConditions.push(eq(transactions.type, 'OUT'));
  // Penjualan hanya berasal dari Surat Perintah Pengambilan / Job Order.
  // Transfer antar gudang juga membuat transaksi OUT, tetapi tidak memiliki DO.
  salesConditions.push(isNotNull(transactions.doNumber));
  salesConditions.push(gte(transactions.createdAt, sinceDate));
  if (categoryId) salesConditions.push(eq(transactions.categoryId, categoryId));
  if (ownerId) salesConditions.push(eq(transactions.ownerId, ownerId));
  if (search) {
    salesConditions.push(
      or(ilike(transactions.productName, `%${search}%`), ilike(transactions.sku, `%${search}%`)),
    );
  }

  const salesRows = await db
    .select({
      productKey: salesKeyExpr,
      productName: sql<string>`MAX(${transactions.productName})`,
      sku: sql<string>`MAX(COALESCE(${transactions.sku}, ''))`,
      totalOutQty: sql<number>`COALESCE(SUM(${transactions.qty}), 0)`,
    })
    .from(transactions)
    .where(and(...salesConditions))
    .groupBy(salesKeyExpr);

  // ── WIP manual (per lokasi) ───────────────────────────────────────────
  const wipRows = ownerId
    ? []
    : await db.select().from(mpsWip).where(eq(mpsWip.locationId, locationId));

  // ── Pindah gudang yang masih dalam perjalanan (in_transit) menuju lokasi
  // ini ───────────────────────────────────────────────────────────────────
  // Selama status transfer masih "in_transit", seluruh qty_transfer item
  // dianggap masih dalam perjalanan (belum ada penerimaan parsial — proses
  // confirm-in mengubah status transfer & item sekaligus dalam satu
  // transaksi, jadi tidak ada transfer in_transit dengan item yang sudah
  // sebagian diterima).
  const transferRows = await db
    .select({
      productKey: transferKeyExpr,
      productName: sql<string>`MAX(${warehouseTransferItems.productName})`,
      sku: sql<string>`MAX(COALESCE(${warehouseTransferItems.sku}, ''))`,
      transferQty: sql<number>`COALESCE(SUM(${warehouseTransferItems.qtyTransfer}), 0)`,
    })
    .from(warehouseTransferItems)
    .innerJoin(warehouseTransfers, eq(warehouseTransferItems.transferId, warehouseTransfers.id))
    .where(
      and(
        eq(warehouseTransfers.toLocationId, locationId),
        eq(warehouseTransfers.status, 'in_transit'),
        ownerId ? eq(warehouseTransferItems.ownerId, ownerId) : undefined,
      ),
    )
    .groupBy(transferKeyExpr);

  // ── Product master (untuk enrichment SKU & kategori) ─────────────────
  // Beberapa baris inventory lama tidak punya product_id terisi (data
  // legacy free-text), jadi LEFT JOIN products di query stok di atas gagal
  // membawa sku/kategori untuk baris tsb. Di sini kita load seluruh master
  // produk sekali, lalu resolve fallback lewat pencocokan nama yang
  // dinormalisasi — pola yang sama dipakai di perbaikan Quick Locate.
  const normalizeName = (s: string | null | undefined) =>
    (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

  const productMasterRows = await db
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      categoryId: sql<string | null>`${products.categoryId}::text`,
      categoryName: categories.name,
      categoryColor: categories.color,
      isiPerCarton: products.isiPerCarton,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id));

  const productByName = new Map<string, (typeof productMasterRows)[number]>();
  for (const p of productMasterRows) {
    const key = normalizeName(p.name);
    if (key && !productByName.has(key)) productByName.set(key, p);
  }

  type Row = {
    productKey: string;
    productName: string;
    sku: string;
    categoryId: string | null;
    categoryName: string | null;
    categoryColor: string | null;
    unit: string | null;
    stockQty: number;
    wipQty: number;
    transferQty: number;
    totalOutQty: number;
    isiPerCarton: number | null;
  };

  const map = new Map<string, Row>();

  for (const r of stockRows) {
    map.set(r.productKey, {
      productKey: r.productKey,
      productName: r.productName || '(Tanpa nama)',
      sku: r.sku || '',
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      categoryColor: r.categoryColor,
      unit: r.unit || null,
      stockQty: Number(r.stockQty) || 0,
      wipQty: 0,
      transferQty: 0,
      totalOutQty: 0,
      isiPerCarton: r.isiPerCarton != null ? Number(r.isiPerCarton) : null,
    });
  }

  for (const r of salesRows) {
    const existing = map.get(r.productKey);
    if (existing) {
      existing.totalOutQty = Number(r.totalOutQty) || 0;
    } else {
      // Produk pernah keluar dalam window ini tapi stok sekarang 0 sesuai
      // filter aktif — tetap tampilkan karena relevan untuk estimasi habis.
      map.set(r.productKey, {
        productKey: r.productKey,
        productName: r.productName || '(Tanpa nama)',
        sku: r.sku || '',
        categoryId: null,
        categoryName: null,
        categoryColor: null,
        unit: null,
        stockQty: 0,
        wipQty: 0,
        transferQty: 0,
        totalOutQty: Number(r.totalOutQty) || 0,
        isiPerCarton: null,
      });
    }
  }

  for (const w of wipRows) {
    const existing = map.get(w.productKey);
    if (existing) {
      existing.wipQty = w.wipQty;
    } else if (!categoryId) {
      // Baris WIP manual tanpa stok/penjualan yang cocok filter saat ini.
      // Kalau sedang filter kategori, jangan dimunculkan (kategori tidak diketahui).
      if (
        !search ||
        w.productName?.toLowerCase().includes(search.toLowerCase()) ||
        w.sku?.toLowerCase().includes(search.toLowerCase())
      ) {
        map.set(w.productKey, {
          productKey: w.productKey,
          productName: w.productName || '(Tanpa nama)',
          sku: w.sku || '',
          categoryId: null,
          categoryName: null,
          categoryColor: null,
          unit: null,
          stockQty: 0,
          wipQty: w.wipQty,
          transferQty: 0,
          totalOutQty: 0,
          isiPerCarton: null,
        });
      }
    }
  }

  for (const t of transferRows) {
    const qty = Number(t.transferQty) || 0;
    const existing = map.get(t.productKey);
    if (existing) {
      existing.transferQty = qty;
    } else if (!categoryId) {
      // Barang sedang dalam perjalanan (pindah gudang) tapi belum ada
      // stok/penjualan/WIP yang cocok dengan filter saat ini. Kalau sedang
      // filter kategori, jangan dimunculkan (kategori tidak diketahui).
      if (
        !search ||
        t.productName?.toLowerCase().includes(search.toLowerCase()) ||
        t.sku?.toLowerCase().includes(search.toLowerCase())
      ) {
        map.set(t.productKey, {
          productKey: t.productKey,
          productName: t.productName || '(Tanpa nama)',
          sku: t.sku || '',
          categoryId: null,
          categoryName: null,
          categoryColor: null,
          unit: null,
          stockQty: 0,
          wipQty: 0,
          transferQty: qty,
          totalOutQty: 0,
          isiPerCarton: null,
        });
      }
    }
  }

  // Enrichment fallback: kalau SKU atau kategori masih kosong (baris inventory
  // legacy tanpa product_id), coba cocokkan nama produk yang dinormalisasi ke
  // master produk supaya SKU & kategori tetap tampil di tabel MPS.
  for (const r of Array.from(map.values())) {
    const skuMissing = !r.sku;
    const categoryMissing = !r.categoryName;
    if (!skuMissing && !categoryMissing && r.isiPerCarton != null) continue;

    const matched = productByName.get(normalizeName(r.productName));
    if (!matched) continue;

    if (skuMissing && matched.sku) r.sku = matched.sku;
    if (categoryMissing && matched.categoryId) {
      r.categoryId = matched.categoryId;
      r.categoryName = matched.categoryName;
      r.categoryColor = matched.categoryColor;
    }
    if (r.isiPerCarton == null && matched.isiPerCarton != null) {
      r.isiPerCarton = matched.isiPerCarton;
    }
  }

  let result = Array.from(map.values()).map((r) => {
    const avgDailySales = r.totalOutQty / days;
    // Rata-rata penjualan dibulatkan ke atas dulu sebelum dipakai membagi
    // Stok Akhir — perkiraan konsumsi harian yang lebih konservatif (safe
    // life tidak dilebih-lebihkan) daripada memakai angka pecahan mentah.
    const avgDailySalesRounded = Math.ceil(avgDailySales);
    // Stok Akhir = Jumlah Stok + Pindah Gudang (in_transit) + WIP.
    // CATATAN PERBAIKAN: sebelumnya Stok Akhir dihitung dengan MENGURANGI
    // rata-rata penjualan harian (stok + wip − avgDailySales), yang salah
    // secara logika — itu membuat Stok Akhir jadi proyeksi 1 hari ke depan,
    // padahal Safe Life sudah menghitung estimasi habis dari rata-rata
    // penjualan tsb secara terpisah. Stok Akhir sekarang murni total
    // persediaan yang tersedia/akan tersedia (stok fisik + barang yang
    // sedang dalam perjalanan pindah gudang + WIP produksi).
    const finalStock = r.stockQty + r.transferQty + r.wipQty;
    let safeLifeDays: number | null;
    if (avgDailySalesRounded <= 0) {
      safeLifeDays = null; // tidak ada tren keluar → tidak bisa diestimasi habis
    } else {
      safeLifeDays = finalStock <= 0 ? 0 : finalStock / avgDailySalesRounded;
    }
    // Proyeksi dalam Pcs (isi per carton) — lebih presisi dari sekadar carton
    // bulat, khusus produk yang isi_per_carton-nya sudah diisi di Master
    // Produk. null kalau datanya belum lengkap, bukan 0 (bedakan dari nol asli).
    const isi = r.isiPerCarton;
    return {
      productKey: r.productKey,
      sku: r.sku,
      productName: r.productName,
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      categoryColor: r.categoryColor,
      unit: r.unit,
      stockQty: r.stockQty,
      wipQty: r.wipQty,
      transferQty: r.transferQty,
      avgDailySales: Math.round(avgDailySales * 100) / 100,
      avgDailySalesRounded,
      finalStock: Math.round(finalStock * 100) / 100,
      safeLifeDays: safeLifeDays === null ? null : Math.round(safeLifeDays * 10) / 10,
      isiPerCarton: isi,
      stockQtyPcs: isi != null ? r.stockQty * isi : null,
      wipQtyPcs: isi != null ? r.wipQty * isi : null,
      transferQtyPcs: isi != null ? r.transferQty * isi : null,
      finalStockPcs: isi != null ? Math.round(finalStock * isi * 100) / 100 : null,
    };
  });

  if (onlyCritical) {
    result = result.filter((r) => r.safeLifeDays !== null && r.safeLifeDays <= criticalDays);
  }

  result.sort((a, b) => {
    const aInf = a.safeLifeDays === null;
    const bInf = b.safeLifeDays === null;
    if (aInf && bInf) return a.productName.localeCompare(b.productName);
    if (aInf) return 1;
    if (bInf) return -1;
    return (a.safeLifeDays as number) - (b.safeLifeDays as number);
  });

  return NextResponse.json(toSnake(result));
}

// ── PATCH /api/mps ────────────────────────────────────────────────────
// Upsert WIP manual untuk satu produk dalam satu lokasi.
// Body: { location_id, product_key, product_name?, sku?, wip_qty }
export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const userId = (session.user as any).id;
  const body = await req.json();
  const {
    location_id: locationId,
    product_key: productKey,
    product_name: productName,
    sku,
    wip_qty: wipQtyRaw,
  } = body;

  if (!locationId || !productKey) {
    return NextResponse.json({ error: 'location_id dan product_key wajib diisi' }, { status: 400 });
  }

  const wipQty = Math.max(0, parseInt(wipQtyRaw ?? '0') || 0);

  const [row] = await db
    .insert(mpsWip)
    .values({
      locationId,
      productKey,
      productName: productName ?? null,
      sku: sku ?? null,
      wipQty,
      updatedBy: userId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [mpsWip.locationId, mpsWip.productKey],
      set: {
        wipQty,
        productName: productName ?? null,
        sku: sku ?? null,
        updatedBy: userId,
        updatedAt: new Date(),
      },
    })
    .returning();

  return NextResponse.json(toSnake(row));
}

// ── DELETE /api/mps ───────────────────────────────────────────────────
// Reset WIP manual ke 0.
// Body: { location_id, product_key }              → reset satu produk
// Body: { location_id, reset_all: true }           → reset SEMUA produk di lokasi ini
export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { location_id: locationId, product_key: productKey, reset_all: resetAll } = body;

  if (!locationId) {
    return NextResponse.json({ error: 'location_id wajib diisi' }, { status: 400 });
  }

  if (resetAll) {
    await db.delete(mpsWip).where(eq(mpsWip.locationId, locationId));
    return NextResponse.json({ success: true, reset: 'all' });
  }

  if (!productKey) {
    return NextResponse.json(
      { error: 'product_key wajib diisi (atau kirim reset_all: true)' },
      { status: 400 },
    );
  }

  await db
    .delete(mpsWip)
    .where(and(eq(mpsWip.locationId, locationId), eq(mpsWip.productKey, productKey)));

  return NextResponse.json({ success: true, reset: productKey });
}
