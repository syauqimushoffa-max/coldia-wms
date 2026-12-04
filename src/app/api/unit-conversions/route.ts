import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { unitConversions, products } from "@/lib/db/schema";
import { eq, isNull, or, asc, inArray } from "drizzle-orm";
import { toSnake, toCamel } from "@/lib/utils";

// GET /api/unit-conversions?product_id=...  (atau ?sku=...)
// Mengembalikan baris konversi milik produk tsb DIGABUNG dengan baris default
// global (product_id null), diurutkan sort_order — dipakai sebagai chain
// Karton -> Pack -> Pcs, dst.
//
// Catatan penting: master produk di database ini kadang punya BARIS GANDA
// untuk SKU yang sama (data legacy). Kalau konversi diisi lewat satu baris
// produk tapi inventory merujuk ke baris duplikatnya, konversi jadi
// "tidak ketemu". Untuk menghindari itu, endpoint ini mencari SEMUA product_id
// yang berbagi SKU yang sama dengan produk yang diminta, lalu menggabungkan
// baris konversi dari semua duplikat itu — bukan cuma exact product_id.
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get("product_id");
  const skuParam = searchParams.get("sku");
  const listProductIds = searchParams.get("list_product_ids");

  // Mode ringan khusus untuk halaman Products: cuma butuh tahu produk MANA
  // saja yang sudah punya minimal 1 baris konversi, tanpa perlu detail baris
  // konversinya — dipakai untuk badge "Konversi Tersedia" di daftar produk.
  if (listProductIds) {
    const rows = await db
      .selectDistinct({ productId: unitConversions.productId })
      .from(unitConversions);
    const ids = rows.map((r) => r.productId).filter((id): id is string => id !== null);
    return NextResponse.json(ids);
  }

  if (!productId && !skuParam) {
    return NextResponse.json({ error: "product_id atau sku wajib diisi" }, { status: 400 });
  }

  // Cari SKU acuan: dari param langsung, atau dari product_id yang dikirim.
  let sku = skuParam;
  if (!sku && productId) {
    const [p] = await db.select({ sku: products.sku }).from(products).where(eq(products.id, productId)).limit(1);
    sku = p?.sku ?? null;
  }

  // Kumpulkan semua product_id yang relevan: produk yang diminta + semua
  // duplikat lain dengan SKU yang sama.
  const relevantIds = new Set<string>();
  if (productId) relevantIds.add(productId);
  if (sku) {
    const dupes = await db.select({ id: products.id }).from(products).where(eq(products.sku, sku));
    for (const d of dupes) relevantIds.add(d.id);
  }

  if (relevantIds.size === 0) {
    return NextResponse.json([]);
  }

  const rows = await db
    .select()
    .from(unitConversions)
    .where(or(inArray(unitConversions.productId, Array.from(relevantIds)), isNull(unitConversions.productId)))
    .orderBy(asc(unitConversions.sortOrder));

  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const data = toCamel(body);
  data.createdBy = (session.user as { id?: string })?.id ?? null;

  const [row] = await db.insert(unitConversions).values(data).returning();
  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, ...data } = await req.json();
  await db
    .update(unitConversions)
    .set({ ...toCamel(data), updatedAt: new Date() })
    .where(eq(unitConversions.id, id));
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await req.json();
  await db.delete(unitConversions).where(eq(unitConversions.id, id));
  return NextResponse.json({ success: true });
}
