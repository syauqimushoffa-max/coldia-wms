import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  warehouseTransfers,
  warehouseTransferItems,
  inventory,
  transactions,
  locations,
  palletSlots,
  owners,
} from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';
import { linkOwnerToLocation, checkOwnerAllowedAtChamber } from '@/lib/locationOwners';

function summarizeAddresses(addresses: string[]): string {
  if (addresses.length <= 3) return addresses.join(', ');
  return `${addresses.slice(0, 3).join(', ')} +${addresses.length - 3} lainnya`;
}

// Normalisasi nama produk (trim, lowercase, rapikan spasi ganda) — dipakai
// sebagai fallback pencocokan inventory saat product_id tidak bisa diandalkan
// (data master produk lama/terduplikasi bisa punya product_id beda-beda untuk
// nama produk yang sebenarnya sama).
function normalizeProductName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  if (callerRole === 'operator') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // userId selalu dari session server — tidak pernah dari body
  const userId = (session.user as any).id;
  const { transfer_id, items: itemsPayload, receiving_notes: receivingNotesRaw } = await req.json();
  // ── Catatan penerimaan diisi bebas oleh gudang penerima (setara No. Ref
  // di form Barang Masuk), digabung ke depan catatan otomatis supaya
  // riwayat asal transfer tetap tercatat sekaligus tetap bisa dilacak
  // lewat catatan yang diisi gudang penerima. ──
  const receivingNotes = typeof receivingNotesRaw === 'string' ? receivingNotesRaw.trim() : '';
  if (!transfer_id) {
    return NextResponse.json({ error: 'transfer_id required' }, { status: 400 });
  }
  if (!Array.isArray(itemsPayload) || itemsPayload.length === 0) {
    return NextResponse.json({ error: 'items required' }, { status: 400 });
  }

  try {
    const updated = await db.transaction(async (tx) => {
      const [transfer] = await tx
        .select()
        .from(warehouseTransfers)
        .where(eq(warehouseTransfers.id, transfer_id));

      if (!transfer) throw new Error('NOT_FOUND');

      // ── Guard idempotensi: cegah penerimaan ganda ──
      if (transfer.status !== 'in_transit') {
        throw new Error(`ALREADY_PROCESSED:${transfer.status}`);
      }

      const transferItems = await tx
        .select()
        .from(warehouseTransferItems)
        .where(eq(warehouseTransferItems.transferId, transfer_id));

      const toLoc = transfer.toLocationId
        ? await tx.select().from(locations).where(eq(locations.id, transfer.toLocationId))
        : [];
      const toLocation = toLoc[0] ?? null;

      const fromLoc = transfer.fromLocationId
        ? await tx.select().from(locations).where(eq(locations.id, transfer.fromLocationId))
        : [];
      const fromLocation = fromLoc[0] ?? null;

      // FIX: sebelumnya inventory hasil terima transfer disisipkan tanpa
      // slot_id, jadi pallet_slots (peta gudang) tidak pernah ikut ter-update
      // meski barang sudah masuk ke inventory. Di sini kita resolve slot_id
      // dari master pallet_slots berdasarkan address + chamber tujuan, lalu
      // kumpulkan slot mana saja yang tersentuh untuk direkalkulasi statistiknya
      // (item_count/total_qty/is_occupied) di akhir transaksi.
      const touchedSlotIds = new Set<string>();

      // ── Kumpulkan data label per alokasi (baris palet) yang tersentuh saat
      // penerimaan, supaya frontend bisa langsung cetak semua barcode begitu
      // konfirmasi berhasil tanpa perlu fetch inventory terpisah. ──
      const createdLabels: Array<{
        serialNo: string;
        address: string;
        qty: number;
        chamberToId: string;
        productName: string | null;
        sku: string | null;
        unit: string | null;
        expDate: string | null;
        batchNo: string | null;
        categoryId: string | null;
        status: string;
        ownerCode: string | null;
      }> = [];
      // FIX: sebelumnya 1 label dibuat per ALOKASI (bisa berasal dari beberapa
      // baris kirim/pallet asal yang berbeda), walau ujung-ujungnya semua
      // digabung ke 1 baris inventory yang sama di alamat tujuan. Akibatnya
      // 1 alamat bisa mencetak beberapa label dengan serial sama tapi qty
      // terpecah-pecah (mis. 20 lalu 10) — boros kertas & membingungkan.
      // Sekarang label diakumulasi per inventory_id akhir, supaya 1 alamat
      // hasil gabungan = 1 label dengan qty totalnya.
      const labelIndexByInventoryId = new Map<string, number>();
      // FIX: sama seperti label, insert baris `transactions` (dipakai halaman
      // Barang Masuk/Inbound Report) sebelumnya juga selalu 1 baris per
      // ALOKASI, walau qty-nya ujungnya digabung ke 1 baris inventory yang
      // sama. Akibatnya laporan barang masuk tetap menampilkan beberapa
      // baris terpecah (mis. 20 lalu 10) untuk 1 alamat, padahal inventory &
      // label sudah benar tergabung. Sekarang transaksi juga diakumulasi per
      // inventory_id akhir — kontribusi berikutnya ke inventory yang sama
      // meng-update qty transaksi yang sudah ada, bukan insert baris baru.
      const transactionByInventoryId = new Map<string, { id: string; qty: number }>();

      // ── Ringkasan cepat: true kalau minimal 1 baris item pada penerimaan
      // ini punya temuan ketidaksesuaian, disimpan ke header transfer di
      // akhir supaya riwayat bisa memfilter tanpa join ke item. ──
      let hasAnyDiscrepancy = false;

      // Pemilik: dipakai untuk (a) fallback bila item tidak punya pemilik dan
      // (b) kode pemilik yang dicetak di label penerimaan.
      const ownerRows = await tx
        .select({ id: owners.id, code: owners.code, isDefault: owners.isDefault })
        .from(owners);
      const defaultOwnerId = ownerRows.find((o) => o.isDefault)?.id ?? null;
      const ownerCodeById = new Map(ownerRows.map((o) => [o.id, o.code]));

      for (const itemAddr of itemsPayload) {
        const item = transferItems.find((i) => i.id === itemAddr.id);
        if (!item) continue;

        // ── Temuan ketidaksesuaian barang diterima vs. surat jalan (opsional,
        // diisi gudang penerima saat barang tidak sesuai): salah item, qty
        // kurang, qty lebih, tidak diterima sama sekali, atau lainnya. ──
        const discrepancyType: string | null =
          typeof itemAddr.discrepancy_type === 'string' && itemAddr.discrepancy_type.trim()
            ? itemAddr.discrepancy_type.trim()
            : null;
        const discrepancyNotes: string | null =
          typeof itemAddr.discrepancy_notes === 'string' && itemAddr.discrepancy_notes.trim()
            ? itemAddr.discrepancy_notes.trim()
            : null;
        if (discrepancyType) hasAnyDiscrepancy = true;

        // ── Override pemilik barang dari gudang penerima (opsional). Bila diisi,
        //    harus pemilik yang valid (aktif) — dieksekusi sekali dan dipakai untuk
        //    semua alokasi baris ini. Bila kosong, ikut rantai pemilik bawaan:
        //    snapshot baris transfer → pemilik inventory asal → pemilik default. ──
        const clientOwnerRaw: string | null =
          typeof itemAddr.owner_id === 'string' && itemAddr.owner_id.trim()
            ? itemAddr.owner_id.trim()
            : null;

        const allocations: Array<{ address_to: string; qty: number }> = Array.isArray(
          itemAddr.allocations,
        )
          ? itemAddr.allocations
          : [];

        // ── Barang yang ditandai "tidak diterima sama sekali" (qty 0) atau
        // "salah item" (fisik yang datang bukan barang yang dimaksud) tidak
        // perlu alokasi slot/qty — cukup dicatat sebagai temuan tanpa
        // menyentuh inventory, supaya stok tidak ikut tercatat masuk untuk
        // barang yang sebenarnya tidak diterima. ──
        let clientOwnerId: string | null = null;
        if (clientOwnerRaw) {
          const [clientOwner] = await tx
            .select({ id: owners.id, isActive: owners.isActive })
            .from(owners)
            .where(eq(owners.id, clientOwnerRaw))
            .limit(1);
          if (!clientOwner || !clientOwner.isActive) {
            throw new Error(
              `VALIDATION:Pemilik barang tidak valid atau tidak aktif untuk ${item.productName}`,
            );
          }
          const ownerMsg = await checkOwnerAllowedAtChamber(tx, clientOwner.id, itemAddr.chamber_to_id);
           if (ownerMsg) throw new Error(`VALIDATION:${ownerMsg}`);
          clientOwnerId = clientOwner.id;
        }

        const isNoReceive =
          (discrepancyType === 'qty_zero' || discrepancyType === 'wrong_item') &&
          allocations.length === 0;

        if (isNoReceive) {
          if (!discrepancyNotes) {
            throw new Error(`VALIDATION:Isi keterangan temuan untuk ${item.productName}`);
          }
          await tx
            .update(warehouseTransferItems)
            .set({
              chamberToId: itemAddr.chamber_to_id || null,
              qtyReceived: 0,
              status: 'discrepancy',
              discrepancyType,
              discrepancyNotes,
            })
            .where(eq(warehouseTransferItems.id, itemAddr.id));
          continue;
        }

        // ── Validasi input sebelum menyentuh data ──
        if (!itemAddr.chamber_to_id) {
          throw new Error(`VALIDATION:Chamber tujuan wajib diisi untuk ${item.productName}`);
        }
        if (allocations.length === 0) {
          throw new Error(`VALIDATION:Isi minimal 1 lokasi tujuan untuk ${item.productName}`);
        }
        if (discrepancyType && !discrepancyNotes) {
          throw new Error(`VALIDATION:Isi keterangan temuan untuk ${item.productName}`);
        }

        let totalQty = 0;
        for (const a of allocations) {
          if (!a.address_to || !String(a.address_to).trim()) {
            throw new Error(`VALIDATION:Alamat slot tujuan wajib diisi untuk ${item.productName}`);
          }
          const q = Number(a.qty);
          if (!Number.isFinite(q) || q <= 0) {
            throw new Error(
              `VALIDATION:Qty pada salah satu lokasi ${item.productName} harus lebih dari 0`,
            );
          }
          totalQty += q;
        }
        // Kelebihan qty terhadap surat jalan hanya diperbolehkan kalau sudah
        // ditandai sebagai temuan "qty lebih" — kelebihan tanpa penjelasan
        // tetap ditolak seperti sebelumnya.
        if (totalQty > item.qtyTransfer && discrepancyType !== 'qty_over') {
          throw new Error(
            `VALIDATION:Total qty diterima untuk ${item.productName} (${totalQty}) melebihi qty kirim (${item.qtyTransfer})`,
          );
        }

        const usedAddresses: string[] = [];
        let primaryInventoryId: string | null = null;

        // Pemilik barang ikut berpindah bersama stok: baris penerimaan hanya
        // boleh digabung ke baris lain di alamat tujuan bila pemiliknya sama,
        // dan baris baru mewarisi pemilik dari inventory asal (null = trigger
        // DB mengisi pemilik default).
        // Urutan: snapshot pemilik di item transfer (dibuat saat draft, tetap
        // ada walau stok asal sudah kosong/terhapus & untuk Input Manual) ->
        // pemilik inventory asal -> pemilik default. Selalu terisi, sehingga
        // aturan "hanya gabung bila pemilik sama" di bawah tidak pernah
        // longgar jadi "gabung ke siapa saja".
        let sourceOwnerId: string | null = clientOwnerId ?? item.ownerId ?? null;
        if (!sourceOwnerId && item.inventoryId) {
          const [srcInv] = await tx
            .select({ ownerId: inventory.ownerId })
            .from(inventory)
            .where(eq(inventory.id, item.inventoryId));
          sourceOwnerId = srcInv?.ownerId ?? null;
        }
        if (!sourceOwnerId) sourceOwnerId = defaultOwnerId;
        const sourceOwnerCode = sourceOwnerId ? (ownerCodeById.get(sourceOwnerId) ?? null) : null;

        // Barang pemilik ini fisik masuk ke lokasi tujuan, jadi pemiliknya otomatis
        // didaftarkan di lokasi tujuan (idempotent) — supaya stok yang diterima
        // tidak "yatim" dari daftar pemilik lokasi.
        if (sourceOwnerId && toLocation) {
          await linkOwnerToLocation(tx, toLocation.id, sourceOwnerId);
        }

        for (const a of allocations) {
          const addressTo = String(a.address_to).trim();
          const qtyReceived = Number(a.qty);
          usedAddresses.push(addressTo);

          const newSerial = `${toLocation?.code ?? 'GD'}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)
            .toUpperCase()}`;

          // Cocokkan ke master pallet_slots (address + chamber tujuan) supaya
          // inventory baru/ter-update terhubung ke slot yang benar dan peta
          // gudang ikut ter-update. Kalau alamatnya belum ada di master
          // (input manual bebas), slotId tetap null seperti sebelumnya.
          const slotRows = await tx
            .select()
            .from(palletSlots)
            .where(
              and(
                eq(palletSlots.address, addressTo),
                eq(palletSlots.chamberId, itemAddr.chamber_to_id),
              ),
            )
            .limit(1);
          const matchedSlot = slotRows[0] ?? null;

          // FIX: sebelumnya alamat yang tidak ada di master pallet_slots tetap
          // diterima (slotId disimpan null, "input manual bebas"). Ini membuka
          // celah salah ketik / alamat gabungan tidak sengaja (mis. "A1-01,
          // A1-02" ditempel jadi satu alamat) yang berujung ke label cetak
          // dengan alamat rangkap. Sekarang alamat tujuan WAJIB terdaftar di
          // master slot chamber tujuan — validasi di server sebagai lapisan
          // kedua selain dropdown pilihan alamat di frontend.
          if (!matchedSlot) {
            throw new Error(
              `VALIDATION:Alamat "${addressTo}" tidak terdaftar di master slot chamber tujuan untuk ${item.productName}. Pilih alamat dari daftar yang tersedia.`,
            );
          }

          // FIX: sebelumnya pencocokan "sudah ada isinya di alamat ini?" hanya
          // mengandalkan product_id persis sama. Untuk 1 produk yang sama tapi
          // berasal dari beberapa baris item transfer (mis. beda batch di
          // gudang asal), product_id antar baris kadang tidak konsisten
          // (data master produk lama/terduplikasi) — akibatnya baris kedua
          // dianggap "produk berbeda" dan dibuatkan inventory + serial baru
          // sendiri, padahal user memilih alamat tujuan yang sama untuk
          // digabung. Ini akar masalah 1 palet pecah jadi 2 baris (mis. 56
          // karton pecah jadi 40 + 16 dengan serial berbeda). Sekarang: kalau
          // product_id tidak ada/tidak cocok, fallback cocokkan berdasarkan
          // nama produk yang dinormalisasi, selama alamat & chamber sama.
          const addressRows = await tx
            .select()
            .from(inventory)
            .where(
              and(
                eq(inventory.address, addressTo),
                eq(inventory.chamberId, itemAddr.chamber_to_id),
              ),
            );

          // BUG FIX: baris inventory lain yang SUDAH ADA di alamat ini (mis.
          // produk berbeda yang sebelumnya masuk lewat jalur yang tidak
          // mengisi slot_id — ditemukan pada "Item Baru" Stock Opname) bisa
          // punya slot_id NULL/tidak sinkron. Karena peta gudang (pallet-slots
          // ?with_inventory=true) JOIN inventory berdasarkan slot_id (bukan
          // address), baris yang slot_id-nya tidak nyambung itu TIDAK PERNAH
          // muncul di peta gudang / tidak ikut dihitung item_count-total_qty
          // slot — walau datanya masih utuh di tabel inventory. Efeknya:
          // begitu produk lain (mis. item A) diterima resmi ke alamat yang
          // sama dan ter-link benar ke slot, alamat itu tampak SEKARANG cuma
          // berisi item A — produk lama (item B) seolah "hilang" padahal
          // cuma putus koneksi ke slot. Perbaikannya: setiap kali alamat ini
          // disentuh saat penerimaan, samakan slot_id SEMUA baris di alamat
          // itu ke slot induk yang benar, terlepas dari produk apa isinya.
          for (const row of addressRows) {
            if (row.slotId !== matchedSlot.id) {
              await tx
                .update(inventory)
                .set({ slotId: matchedSlot.id })
                .where(eq(inventory.id, row.id));
            }
          }
          touchedSlotIds.add(matchedSlot.id);

          const itemNameNorm = normalizeProductName(item.productName);
          const existing = addressRows.find((r) => {
            const productIdMatch =
              Boolean(item.productId) && Boolean(r.productId) && r.productId === item.productId;
            const nameMatch =
              itemNameNorm !== '' && normalizeProductName(r.productName) === itemNameNorm;
            // PENTING: product_id tidak dijadikan syarat eksklusif. Kalau
            // product_id-nya beda (mis. master produk gudang asal terduplikasi
            // untuk nama yang sama) tapi nama produknya identik, tetap
            // dianggap match supaya digabung jadi 1 baris — bukan berhenti di
            // pengecekan product_id lalu gagal fallback ke nama. Ini akar
            // masalah 1 alamat masih pecah jadi beberapa baris (mis. 30 jadi
            // 20+10) walau product_id tiap pallet asal sama-sama terisi.
            const ownerMatch = !sourceOwnerId || r.ownerId === sourceOwnerId;
            return (productIdMatch || nameMatch) && ownerMatch;
          });
          let newInventoryId: string;

          if (existing) {
            await tx
              .update(inventory)
              .set({
                qty: existing.qty + qtyReceived,
                updatedAt: new Date(),
                slotId: matchedSlot ? matchedSlot.id : existing.slotId,
              })
              .where(eq(inventory.id, existing.id));
            newInventoryId = existing.id;
          } else {
            const [newInv] = await tx
              .insert(inventory)
              .values({
                serialNo: newSerial,
                slotId: matchedSlot ? matchedSlot.id : null,
                address: addressTo,
                productId: item.productId,
                productName: item.productName ?? '',
                categoryId: item.categoryId,
                qty: qtyReceived,
                unit: item.unit ?? '',
                expDate: item.expDate,
                batchNo: item.batchNo,
                notes: receivingNotes
                  ? `${receivingNotes} | No. transfer ${transfer.transferCode}`
                  : `No. transfer ${transfer.transferCode}`,
                warehouse: toLocation?.name ?? '',
                chamberId: itemAddr.chamber_to_id,
                createdBy: userId,
                productStatus: 'release',
                ownerId: sourceOwnerId,
              })
              .returning({ id: inventory.id });
            newInventoryId = newInv.id;
          }

          if (matchedSlot) touchedSlotIds.add(matchedSlot.id);

          if (!primaryInventoryId) primaryInventoryId = newInventoryId;

          const existingLabelIdx = labelIndexByInventoryId.get(newInventoryId);
          if (existingLabelIdx !== undefined) {
            createdLabels[existingLabelIdx].qty += qtyReceived;
          } else {
            labelIndexByInventoryId.set(newInventoryId, createdLabels.length);
            createdLabels.push({
              serialNo: existing ? existing.serialNo : newSerial,
              address: addressTo,
              qty: qtyReceived,
              chamberToId: itemAddr.chamber_to_id,
              productName: item.productName ?? null,
              sku: item.sku ?? null,
              unit: item.unit ?? null,
              expDate: item.expDate ?? null,
              batchNo: item.batchNo ?? null,
              categoryId: item.categoryId ?? null,
              status: existing ? (existing.productStatus ?? 'release') : 'release',
              ownerCode: sourceOwnerCode,
            });
          }

          const existingTx = transactionByInventoryId.get(newInventoryId);
          if (existingTx) {
            const updatedQty = existingTx.qty + qtyReceived;
            await tx
              .update(transactions)
              .set({ qty: updatedQty })
              .where(eq(transactions.id, existingTx.id));
            existingTx.qty = updatedQty;
          } else {
            const [newTx] = await tx
              .insert(transactions)
              .values({
                type: 'IN',
                serialNo: existing ? existing.serialNo : newSerial,
                inventoryId: newInventoryId,
                productName: item.productName ?? '',
                sku: item.sku,
                categoryId: item.categoryId,
                qty: qtyReceived,
                unit: item.unit ?? '',
                address: addressTo,
                addressTo: addressTo,
                expDate: item.expDate,
                batchNo: item.batchNo,
                notes: `${receivingNotes ? `${receivingNotes} | ` : ''}No. transfer ${transfer.transferCode} | Asal: ${fromLocation?.name ?? transfer.fromLocationId ?? '—'}${
                  allocations.length > 1
                    ? ` | Alokasi palet ${usedAddresses.length}/${allocations.length}`
                    : ''
                }`,
                warehouse: toLocation?.name ?? '',
                chamberId: itemAddr.chamber_to_id,
                createdBy: userId,
                ownerId: sourceOwnerId,
              })
              .returning({ id: transactions.id });
            transactionByInventoryId.set(newInventoryId, { id: newTx.id, qty: qtyReceived });
          }
        }

        await tx
          .update(warehouseTransferItems)
          .set({
            addressTo: summarizeAddresses(usedAddresses),
            chamberToId: itemAddr.chamber_to_id,
            qtyReceived: totalQty,
            newInventoryId: primaryInventoryId,
            status: discrepancyType
              ? 'discrepancy'
              : totalQty >= item.qtyTransfer
                ? 'received'
                : 'partial',
            discrepancyType,
            discrepancyNotes,
          })
          .where(eq(warehouseTransferItems.id, itemAddr.id));
      }

      // FIX: rekalkulasi statistik pallet_slots (item_count/total_qty/
      // is_occupied) untuk setiap slot yang tersentuh saat penerimaan —
      // sebelumnya peta gudang tidak ikut ter-update walau inventory sudah
      // bertambah, karena tidak ada langkah ini sama sekali di confirm-in.
      for (const slotId of Array.from(touchedSlotIds)) {
        const invRows = await tx
          .select({ qty: inventory.qty })
          .from(inventory)
          .where(eq(inventory.slotId, slotId));
        const itemCount = invRows.length;
        const totalQty = invRows.reduce((sum, r) => sum + (r.qty || 0), 0);
        await tx
          .update(palletSlots)
          .set({ itemCount, totalQty, isOccupied: itemCount > 0 })
          .where(eq(palletSlots.id, slotId));
      }

      const [result] = await tx
        .update(warehouseTransfers)
        .set({
          status: 'received',
          receivedBy: userId,
          receivedAt: new Date(),
          hasDiscrepancy: hasAnyDiscrepancy,
        })
        .where(eq(warehouseTransfers.id, transfer_id))
        .returning();

      return { transfer: result, labels: createdLabels };
    });

    return NextResponse.json({ ...toSnake(updated.transfer), labels: toSnake(updated.labels) });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Transfer tidak ditemukan' }, { status: 404 });
    }
    if (msg.startsWith('ALREADY_PROCESSED:')) {
      const status = msg.split(':')[1];
      return NextResponse.json(
        { error: `Transfer ini sudah berstatus "${status}", tidak bisa diterima ulang.` },
        { status: 409 },
      );
    }
    if (msg.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: msg.replace('VALIDATION:', '') }, { status: 400 });
    }
    // FIX: sebelumnya balikin e.message mentah — untuk error dari Drizzle
    // itu cuma dump teks query ("Failed query: insert into ... params: ..."),
    // BUKAN pesan asli dari Postgres (yang ada di e.cause). dbErrorResponse
    // unwrap itu supaya kelihatan code/detail/constraint yang sebenarnya.
    return dbErrorResponse(e);
  }
}
