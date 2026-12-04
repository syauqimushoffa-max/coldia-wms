import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireRole } from '@/lib/authz';
import { db } from '@/lib/db';
import { profiles, locations } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { normalizeMapColors } from '@/lib/mapColors';
import { normalizeBackground } from '@/lib/background';
import { getLocationIds, normalizeLocationIds, syncProfileLocations } from '@/lib/profileLocations';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const all = searchParams.get('all');
  const withLocation = searchParams.get('with_location');
  const basic = searchParams.get('basic');
  const callerId = (session.user as any).id;
  const callerRole = (session.user as any).role;

  if (basic) {
    const rows = await db
      .select({
        id: profiles.id,
        fullName: profiles.fullName,
      })
      .from(profiles);
    return NextResponse.json(toSnake(rows));
  }

  if (all || withLocation) {
    if (callerRole !== 'admin' && callerRole !== 'supervisor' && callerRole !== 'superadmin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const rows = await db
      .select({
        id: profiles.id,
        email: profiles.email,
        fullName: profiles.fullName,
        role: profiles.role,
        warehouse: profiles.warehouse,
        locationId: profiles.locationId,
        locationName: locations.name,
        createdAt: profiles.createdAt,
      })
      .from(profiles)
      .leftJoin(locations, eq(profiles.locationId, locations.id))
      .orderBy(profiles.role, profiles.email);
    return NextResponse.json(toSnake(rows));
  }

  // Coba ambil dengan font_family & map_colors (kalau kolom sudah ada di DB)
  try {
    const [row] = await db.select().from(profiles).where(eq(profiles.id, callerId)).limit(1);
    return NextResponse.json(
      row ? toSnake({ ...row, locationIds: await getLocationIds(callerId) }) : null,
    );
  } catch (err) {
    // Fallback: kolom font_family / map_colors belum ada di database (migration
    // belum diaplikasikan). Tetap kembalikan profil tanpa kolom ini supaya
    // aplikasi tidak 500.
    const [row] = await db
      .select({
        id: profiles.id,
        email: profiles.email,
        fullName: profiles.fullName,
        role: profiles.role,
        warehouse: profiles.warehouse,
        locationId: profiles.locationId,
        createdAt: profiles.createdAt,
        status: profiles.status,
      })
      .from(profiles)
      .where(eq(profiles.id, callerId))
      .limit(1);
    return NextResponse.json(
      row ? toSnake({ ...row, locationIds: await getLocationIds(callerId) }) : null,
    );
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { id, ...data } = body;
  const callerId = (session.user as any).id;
  const callerRole = (session.user as any).role;
  const targetId = id ?? callerId;

  // Operator hanya bisa edit profil sendiri
  if (targetId !== callerId && callerRole !== 'admin' && callerRole !== 'supervisor' && callerRole !== 'superadmin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Kolom yang boleh diupdate oleh user sendiri
  const allowed: Record<string, unknown> = {};
  if (typeof data.full_name === 'string') allowed.fullName = data.full_name;
  if (typeof data.fullName === 'string') allowed.fullName = data.fullName;
  if (typeof data.font_family === 'string') allowed.fontFamily = data.font_family;
  if (typeof data.fontFamily === 'string') allowed.fontFamily = data.fontFamily;
  if (typeof data.font_color === 'string') allowed.fontColor = data.font_color;
  if (typeof data.fontColor === 'string') allowed.fontColor = data.fontColor;
  if (typeof data.glass_theme === 'boolean') allowed.glassTheme = data.glass_theme;
  if (typeof data.glassTheme === 'boolean') allowed.glassTheme = data.glassTheme;
  const bg = normalizeBackground(data.background);
  if (bg) allowed.background = bg;
  if (data.map_colors && typeof data.map_colors === 'object')
    allowed.mapColors = normalizeMapColors(data.map_colors);
  if (data.mapColors && typeof data.mapColors === 'object')
    allowed.mapColors = normalizeMapColors(data.mapColors);

  const rawLocationIds = data.location_ids ?? data.locationIds;
  const locationIds = normalizeLocationIds(rawLocationIds);

  // Kolom yang hanya bisa diubah admin / supervisor
  if (callerRole === 'admin' || callerRole === 'supervisor' || callerRole === 'superadmin') {
    if (data.role !== undefined) allowed.role = data.role;
    if (rawLocationIds !== undefined) allowed.locationId = locationIds[0] ?? null;
    if (data.location_id !== undefined) allowed.locationId = data.location_id;
    if (data.locationId !== undefined) allowed.locationId = data.locationId;
    if (data.warehouse !== undefined) allowed.warehouse = data.warehouse;
  }

  try {
    await db.update(profiles).set(allowed).where(eq(profiles.id, targetId));
  } catch (err) {
    // Jika kolom font_family/map_colors belum ada di database, retry tanpa kolom
    // tersebut supaya update bidang lain tetap berhasil.
    const retry = { ...allowed };
    let stripped = false;
    if ('fontFamily' in retry) {
      delete retry.fontFamily;
      stripped = true;
    }
    if ('fontColor' in retry) {
      delete retry.fontColor;
      stripped = true;
    }
    if ('mapColors' in retry) {
      delete retry.mapColors;
      stripped = true;
    }
    if ('glassTheme' in retry) {
      delete retry.glassTheme;
      stripped = true;
    }
    if ('background' in retry) {
      delete retry.background;
      stripped = true;
    }
    if (stripped) {
      if (Object.keys(retry).length > 0) {
        await db.update(profiles).set(retry).where(eq(profiles.id, targetId));
      }
      // Kolom font_family/map_colors belum ada di prod — tidak ada yang perlu
      // diupdate untuk bidang ini; update bidang lain (bila ada) sudah selesai.
    } else {
      throw err;
    }
  }

  if (rawLocationIds !== undefined) {
    await syncProfileLocations(db, targetId, locationIds);
  } else if ('locationId' in allowed) {
    await syncProfileLocations(
      db,
      targetId,
      allowed.locationId ? [String(allowed.locationId)] : [],
    );
  }

  return NextResponse.json({ success: true });
}
