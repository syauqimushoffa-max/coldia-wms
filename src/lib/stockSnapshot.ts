import { and, eq, gt, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { inventory, products, stockSnapshots, stockSnapshotItems } from '@/lib/db/schema';

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function wibNow(): { date: string; minutesOfDay: number } {
  const d = new Date(Date.now() + WIB_OFFSET_MS);
  return {
    date: d.toISOString().slice(0, 10),
    minutesOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

export type SnapshotResult = { chamber_id: string; item_count: number; total_qty: number };

export async function chambersAlreadyClosed(chamberIds: string[], snapshotDate: string) {
  if (!chamberIds.length) return [];
  const rows = await db
    .select({ chamberId: stockSnapshots.chamberId })
    .from(stockSnapshots)
    .where(
      and(
        inArray(stockSnapshots.chamberId, chamberIds),
        eq(stockSnapshots.snapshotDate, snapshotDate),
      ),
    );
  return rows.map((r) => r.chamberId);
}

// Salin inventory (qty > 0) tiap chamber ke snapshot, semuanya dalam satu transaksi.
export async function createStockSnapshots(opts: {
  chamberIds: string[];
  snapshotDate: string;
  userId: string | null;
  notes: string | null;
}): Promise<SnapshotResult[]> {
  const { chamberIds, snapshotDate, userId, notes } = opts;

  return db.transaction(async (tx) => {
    const out: SnapshotResult[] = [];
    for (const chamberId of chamberIds) {
      const rows = await tx
        .select({
          id: inventory.id,
          serialNo: inventory.serialNo,
          productId: inventory.productId,
          categoryId: inventory.categoryId,
          sku: products.sku,
          productName: inventory.productName,
          unit: inventory.unit,
          qty: inventory.qty,
          address: inventory.address,
          expDate: inventory.expDate,
          batchNo: inventory.batchNo,
          productStatus: inventory.productStatus,
          ownerId: inventory.ownerId,
        })
        .from(inventory)
        .leftJoin(products, eq(products.id, inventory.productId))
        .where(and(eq(inventory.chamberId, chamberId), gt(inventory.qty, 0)));

      const totalQty = rows.reduce((s, r) => s + r.qty, 0);
      const [header] = await tx
        .insert(stockSnapshots)
        .values({
          snapshotDate,
          chamberId,
          totalQty,
          itemCount: rows.length,
          notes,
          createdBy: userId,
        })
        .returning();

      for (let i = 0; i < rows.length; i += 1000) {
        await tx.insert(stockSnapshotItems).values(
          rows.slice(i, i + 1000).map((r) => ({
            snapshotId: header.id,
            inventoryId: r.id,
            serialNo: r.serialNo,
            chamberId,
            productId: r.productId,
            categoryId: r.categoryId,
            sku: r.sku,
            productName: r.productName,
            unit: r.unit,
            qty: r.qty,
            address: r.address,
            expDate: r.expDate,
            batchNo: r.batchNo,
            productStatus: r.productStatus,
            ownerId: r.ownerId,
          })),
        );
      }
      out.push({ chamber_id: chamberId, item_count: rows.length, total_qty: totalQty });
    }
    return out;
  });
}
