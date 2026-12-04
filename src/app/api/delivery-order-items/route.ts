import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { deliveryOrderItems, deliveryOrders, inventory } from "@/lib/db/schema";
import { eq, inArray } from "drizzle-orm";
import { toSnake, toCamel } from "@/lib/utils";


// Satu DO = satu pemilik barang. Guard terpusat di sini supaya semua jalur
// penambahan item (pencarian, impor Excel, chamber lain, edit DO) otomatis
// tidak bisa memasukkan stok milik pemilik lain.
async function ownerMismatchError(doId: string, inventoryIds: string[]): Promise<string | null> {
  const ids = Array.from(new Set(inventoryIds.filter(Boolean)));
  if (ids.length === 0) return null;

  const [order] = await db
    .select({ ownerId: deliveryOrders.ownerId, doNumber: deliveryOrders.doNumber })
    .from(deliveryOrders)
    .where(eq(deliveryOrders.id, doId));
  if (!order?.ownerId) return null;

  const rows = await db
    .select({ serialNo: inventory.serialNo, productName: inventory.productName, ownerId: inventory.ownerId })
    .from(inventory)
    .where(inArray(inventory.id, ids));
  const bad = rows.filter((r) => r.ownerId !== order.ownerId);
  if (bad.length === 0) return null;

  const list = bad
    .slice(0, 3)
    .map((r) => `${r.productName} (${r.serialNo})`)
    .join(', ');
  return `Item bukan milik pemilik DO ${order.doNumber}: ${list}${bad.length > 3 ? ', …' : ''}`;
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const doId = searchParams.get("do_id");

  if (!doId) return NextResponse.json([]);

  const rows = await db
    .select()
    .from(deliveryOrderItems)
    .where(eq(deliveryOrderItems.doId, doId));

  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const rows = Array.isArray(body) ? body : [body];

  const byDo = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.do_id || !r.inventory_id) continue;
    byDo.set(r.do_id, [...(byDo.get(r.do_id) ?? []), r.inventory_id]);
  }
  for (const [doId, invIds] of Array.from(byDo)) {
    const err = await ownerMismatchError(doId, invIds);
    if (err) return NextResponse.json({ error: err }, { status: 400 });
  }

  const inserted = await db.insert(deliveryOrderItems).values(toCamel(rows)).returning();
  return NextResponse.json(toSnake(inserted));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, ...data } = await req.json();

  if (data.inventory_id) {
    const [cur] = await db
      .select({ doId: deliveryOrderItems.doId })
      .from(deliveryOrderItems)
      .where(eq(deliveryOrderItems.id, id));
    if (cur) {
      const err = await ownerMismatchError(cur.doId, [data.inventory_id]);
      if (err) return NextResponse.json({ error: err }, { status: 400 });
    }
  }

  const [row] = await db
    .update(deliveryOrderItems)
    .set(toCamel(data))
    .where(eq(deliveryOrderItems.id, id))
    .returning();
  return NextResponse.json(toSnake(row));
}

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await req.json();
  await db.delete(deliveryOrderItems).where(eq(deliveryOrderItems.id, id));
  return NextResponse.json({ success: true });
}
