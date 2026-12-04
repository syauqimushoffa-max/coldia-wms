import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requireSuperadmin } from "@/lib/authz";
import { db } from "@/lib/db";
import { products, categories } from "@/lib/db/schema";
import { eq, or, asc } from "drizzle-orm";
import { toSnake, toCamel } from "@/lib/utils";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  const barcodeOrSku = searchParams.get("barcode_or_sku");
  const activeOnly = searchParams.get("active") === "true";

  const baseQuery = db
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      barcode: products.barcode,
      defaultUnit: products.defaultUnit,
      isiPerCarton: products.isiPerCarton,
      beratPerCarton: products.beratPerCarton,
      isiBeratUpdatedBy: products.isiBeratUpdatedBy,
      isiBeratUpdatedAt: products.isiBeratUpdatedAt,
      isActive: products.isActive,
      categoryId: products.categoryId,
      categoryName: categories.name,
      categoryColor: categories.color,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id));

  if (id) {
    const rows = await baseQuery.where(eq(products.id, id)).limit(1);
    return NextResponse.json(toSnake(rows));
  }

  if (barcodeOrSku) {
    const rows = await baseQuery.where(
      or(eq(products.barcode, barcodeOrSku), eq(products.sku, barcodeOrSku))
    );
    return NextResponse.json(toSnake(rows));
  }

  const rows = await baseQuery
    .where(activeOnly ? eq(products.isActive, true) : undefined)
    .orderBy(asc(products.name));
  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const [row] = await db.insert(products).values(toCamel(body)).returning();
  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;
  const { session } = auth;

  const { id, ...data } = await req.json();
  const payload: Record<string, unknown> = toCamel(data);

  // is_active harus boolean sungguhan; string "false" dari client ditolak
  // dengan jelas daripada masuk sebagai nilai aneh ke kolom boolean.
  if ("isActive" in payload && typeof payload.isActive !== "boolean") {
    return NextResponse.json({ error: "is_active harus boolean" }, { status: 400 });
  }

  // Kalau isi/berat per carton diubah, catat siapa & kapan (audit terpisah
  // dari updated_at umum, karena angka ini dipakai untuk kalkulasi kirim/kapasitas).
  if ("isiPerCarton" in payload || "beratPerCarton" in payload) {
    payload.isiBeratUpdatedBy = (session.user as { id?: string })?.id ?? null;
    payload.isiBeratUpdatedAt = new Date();
  }

  await db.update(products).set(payload).where(eq(products.id, id));
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const { id } = await req.json();
  await db.delete(products).where(eq(products.id, id));
  return NextResponse.json({ success: true });
}
