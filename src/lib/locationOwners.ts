import { and, eq } from 'drizzle-orm';
import { chambers, locationOwners, owners } from '@/lib/db/schema';

// `client` = db atau tx (transaksi Drizzle). Dibiarkan any supaya bisa dipakai
// di dua-duanya tanpa pusing tipe.
type Client = any;

export const OWNER_NOT_IN_LOCATION_MSG =
  'Pemilik barang ini tidak terdaftar di lokasi tersebut. Atur di Admin — Setup Chamber.';

export async function getLocationIdOfChamber(
  client: Client,
  chamberId: string | null | undefined,
): Promise<string | null> {
  if (!chamberId) return null;
  const [row] = await client
    .select({ locationId: chambers.locationId })
    .from(chambers)
    .where(eq(chambers.id, chamberId))
    .limit(1);
  return row?.locationId ?? null;
}

export async function isOwnerAllowedAtLocation(
  client: Client,
  ownerId: string,
  locationId: string,
): Promise<boolean> {
  const [row] = await client
    .select({ ownerId: locationOwners.ownerId })
    .from(locationOwners)
    .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.ownerId, ownerId)))
    .limit(1);
  return !!row;
}

// Mengembalikan pesan error bila pemilik TIDAK boleh dipakai di chamber itu,
// atau null bila boleh. Chamber tanpa lokasi (tidak bisa ditentukan) tidak diblok.
export async function checkOwnerAllowedAtChamber(
  client: Client,
  ownerId: string | null | undefined,
  chamberId: string | null | undefined,
): Promise<string | null> {
  if (!ownerId) return null;
  const locationId = await getLocationIdOfChamber(client, chamberId);
  if (!locationId) return null;
  return (await isOwnerAllowedAtLocation(client, ownerId, locationId))
    ? null
    : OWNER_NOT_IN_LOCATION_MSG;
}

export async function checkOwnerAllowedAtLocation(
  client: Client,
  ownerId: string | null | undefined,
  locationId: string | null | undefined,
): Promise<string | null> {
  if (!ownerId || !locationId) return null;
  return (await isOwnerAllowedAtLocation(client, ownerId, locationId))
    ? null
    : OWNER_NOT_IN_LOCATION_MSG;
}

// Pemilik default sebuah lokasi (dipakai bila form tidak mengirim pemilik).
export async function getLocationDefaultOwnerId(
  client: Client,
  locationId: string | null | undefined,
): Promise<string | null> {
  if (!locationId) return null;
  const [row] = await client
    .select({ ownerId: locationOwners.ownerId })
    .from(locationOwners)
    .innerJoin(owners, eq(owners.id, locationOwners.ownerId))
    .where(
      and(
        eq(locationOwners.locationId, locationId),
        eq(locationOwners.isDefault, true),
        eq(owners.isActive, true),
      ),
    )
    .limit(1);
  return row?.ownerId ?? null;
}

// Pasang pemilik ke lokasi (idempotent). Bila lokasi belum punya default,
// pemilik ini jadi default-nya.
export async function linkOwnerToLocation(
  client: Client,
  locationId: string,
  ownerId: string,
): Promise<void> {
  const [hasDefault] = await client
    .select({ ownerId: locationOwners.ownerId })
    .from(locationOwners)
    .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.isDefault, true)))
    .limit(1);
  await client
    .insert(locationOwners)
    .values({ locationId, ownerId, isDefault: !hasDefault })
    .onConflictDoNothing();
}
