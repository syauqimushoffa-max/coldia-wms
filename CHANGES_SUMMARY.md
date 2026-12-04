# Fix: Dashboard slot stats consistency with warehouse map

## Problem

Stats cards on the dashboard page showing empty/filled slot counts differed from the warehouse map because they used different data sources:

- **Dashboard** (`src/app/(dashboard)/dashboard/page.tsx`): Used the `is_occupied` boolean field from the `pallet_slots` database table directly.
- **Map** (`src/app/(dashboard)/map/page.tsx`): Determined occupancy by joining inventory data and checking `serial_no`/`inventories.length > 0`.

The `is_occupied` field in the database becomes stale because it's only updated in specific API routes (`inventory`, `warehouse-transfers confirm-in/out`, `RPC`), not in all code paths that add/remove inventory.

## Fix

Modified `src/app/(dashboard)/dashboard/page.tsx` to compute occupancy from the inventory data already fetched, matching the map's logic:

1. Build a `slotToInv` map from the fetched inventory records, grouping by `slot_id`
2. Count a slot as **occupied** if it has at least one inventory record with `qty > 0`
3. Empty slots = total - occupied

This ensures dashboard stats always reflect actual inventory state, consistent with the warehouse map.

## Files Changed

- `src/app/(dashboard)/dashboard/page.tsx` - Replaced `slots.filter((s) => s.is_occupied).length` with inventory-based occupancy calculation

## Verification

- `tsc --noEmit` ✅ no errors
- `next lint` ✅ no warnings/errors
- `npm run build` ✅ compiles successfully

# AR Risk Score UI Improvements - Complete

## Changes Across 3 Pages

### 1. Main AR Risk Score Page (`src/app/(dashboard)/audit/page.tsx`)

**Added "Hapus Data Contoh" button:**

- New button in the data source section that clears demo/sample data
- Only enabled when data is loaded
- Title: "Hapus data contoh"

**Filter Consolidation (1 line):**

- Removed `flex-wrap` from filter container
- Search input, filter cabang, filter pembayaran (payment type), and filter level risiko now sit on a single horizontal line

**Existing features (unchanged):**

- "Muat Data Contoh" (Load Sample Data) button
- "Download Contoh Format" (Download Sample Format) button
- "⭱ Unggah Excel" (Upload Excel) button

### 2. Riwayat Pengecekan Page (`src/app/(dashboard)/audit/riwayat/page.tsx`)

**Filter Consolidation (1 line):**

- Removed `flex-wrap` from filter container
- Search, date filters (Dari/Sampai), filter cabang, and filter level risiko now sit on one line

**Added action buttons:**

- "Kembali" - navigates back to audit page
- "Unduh Format Contoh" - links to download sample format

### 3. Detail Riwayat Pengecekan Page (`src/app/(dashboard)/audit/riwayat/[id]/page.tsx`)

**Filter Consolidation (1 line):**

- Removed `flex-wrap` from filter container
- Search, filter cabang, and filter level risiko now sit on one line

## Verification

- `npm run build` ✅ compiles successfully
- `npx tsc --noEmit` ✅ no errors

All changes are UI/layout only - no logic or data-fetching modifications.
