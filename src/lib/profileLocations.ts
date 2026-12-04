import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { profileLocations } from '@/lib/db/schema';

export function normalizeLocationIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return Array.from(new Set(ids));
}

export async function getLocationIds(profileId: string): Promise<string[]> {
  const rows = await db
    .select({ locationId: profileLocations.locationId })
    .from(profileLocations)
    .where(eq(profileLocations.profileId, profileId));
  return rows.map((r) => r.locationId);
}

// Dipakai di dalam transaksi (tx) maupun langsung (db).
export async function syncProfileLocations(
  client: Pick<typeof db, 'delete' | 'insert'>,
  profileId: string,
  ids: string[],
) {
  await client.delete(profileLocations).where(eq(profileLocations.profileId, profileId));
  if (ids.length > 0) {
    await client
      .insert(profileLocations)
      .values(ids.map((locationId) => ({ profileId, locationId })))
      .onConflictDoNothing();
  }
}
