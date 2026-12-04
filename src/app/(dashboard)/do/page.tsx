'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPost, apiPatch, apiDelete, rpc } from '@/lib/api';
import { estimateRowsWeightKg } from '@/lib/unitConversion';
import { compareAddressNatural } from '@/lib/addressSort';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import type { DeliveryOrder, DeliveryOrderItem, DOStatus, Owner } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { useChamber } from '@/context/ChamberContext';
import { differenceInDays, parseISO } from 'date-fns';
import React from 'react';
import * as XLSX from 'xlsx';
import LoadingState from '@/components/LoadingState';
import {
  Eye,
  SquarePen,
  CheckCircle2,
  Search,
  Factory,
  FileSpreadsheet,
  Printer,
  Send,
  Zap,
  X,
  ArrowLeft,
  Plus,
} from 'lucide-react';

// ── Helper ──
function getRemainingDays(expDate: string | null | undefined): number | null {
  if (!expDate) return null;
  try {
    return differenceInDays(parseISO(expDate), new Date());
  } catch (err) {
    console.error('Invalid exp_date format:', expDate, err);
    return null;
  }
}
async function toDataURL(src: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve('');
    img.src = src;
  });
}

function formatExpDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  try {
    return format(parseISO(dateStr), 'dd/MM/yy', { locale: id });
  } catch (err) {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return '—';
      return format(date, 'dd/MM/yy', { locale: id });
    } catch (e) {
      return '—';
    }
  }
}

function formatDateSafely(dateStr: string | null | undefined, includeTime = false): string {
  if (!dateStr) return '—';
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return '—';
    return format(date, includeTime ? 'd MMMM yyyy HH:mm' : 'd MMMM yyyy', {
      locale: id,
    });
  } catch (err) {
    return '—';
  }
}

// ─── Status config ───────────────────────────────────────────
const DO_STATUS: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: 'var(--accent)', bg: 'rgba(180,180,180,.1)' },
  issued: {
    label: 'Diterbitkan',
    color: 'var(--accent)',
    bg: 'rgb(var(--accent-rgb) / .1)',
  },
  validated: {
    label: 'Divalidasi',
    color: 'var(--warn)',
    bg: 'rgba(255,194,53,.1)',
  },
  executed: {
    label: 'Selesai',
    color: 'var(--accent)',
    bg: 'rgba(0,255,157,.1)',
  },
  cancelled: {
    label: 'Dibatalkan',
    color: 'var(--accent2)',
    bg: 'rgba(255,92,53,.1)',
  },
};

const DO_PAGE_SIZE = 25;

const ITEM_STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: 'Belum validasi', color: 'var(--dim)' },
  ok: { label: 'Sesuai', color: 'var(--accent3)' },
  short: { label: 'Kurang', color: 'var(--warn)' },
  excess: { label: 'Lebih', color: 'var(--accent2)' },
  missing: { label: 'Tidak ada', color: 'var(--warn)' },
};

function itemStatusFromQty(
  qtyOrder: number,
  qtyActual: number | null,
): DeliveryOrderItem['status'] {
  if (qtyActual === null) return 'pending';
  if (qtyActual === 0) return 'missing';
  if (qtyActual === qtyOrder) return 'ok';
  if (qtyActual < qtyOrder) return 'short';
  return 'excess';
}

// ─── Tipe untuk preview import Excel ─────────────────────────
interface ImportPreviewRow {
  sku: string;
  productName: string;
  qtyRequested: number;
  unit: string;
  slots: {
    inventoryId: string;
    address: string;
    serial_no: string;
    product_name: string;
    category_id: string | null;
    expDate: string | null;
    qtyAvailable: number;
    qtyTake: number;
    unit: string;
  }[];
  status: 'ok' | 'partial' | 'not_found' | 'insufficient';
  qtyFulfilled: number;
  qtyShortfall: number;
}

interface OtherChamberItem {
  id: string;
  inventory_id: string;
  product_name: string;
  serial_no: string | null;
  sku: string | null;
  address: string;
  exp_date: string | null;
  qty: number;
  reserved_qty: number;
  unit: string;
  category_id: string | null;
  chamber_id: string;
  chamber_name: string;
  qty_order: number;
}

// ─── EditDOModal ─────────────────────────────────────────────
interface EditDOModalProps {
  order: DeliveryOrder;
  items: DeliveryOrderItem[];
  activeChamber: any;
  warehouseCode: string;
  chamberLabel: string;
  onClose: () => void;
  onSaved: () => void;
}

function EditDOModal({
  order,
  items: initialItems,
  activeChamber,
  warehouseCode,
  chamberLabel,
  onClose,
  onSaved,
}: EditDOModalProps) {
  const { data: session } = useSession();
  const opnameGate = useOpnameGate();
  const pendingActionRef = useRef<null | (() => void)>(null);
  const [items, setItems] = useState<DeliveryOrderItem[]>(initialItems);
  const [saving, setSaving] = useState(false);
  const [editQty, setEditQty] = useState<Record<string, string>>({});
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [addSearch, setAddSearch] = useState('');
  const [addResults, setAddResults] = useState<any[]>([]);
  const [addSelectedItems, setAddSelectedItems] = useState<any[]>([]);
  const [addSearching, setAddSearching] = useState(false);
  const [changeLog, setChangeLog] = useState<string[]>([]);

  // Initialize editQty from items
  useEffect(() => {
    const init: Record<string, string> = {};
    initialItems.forEach((item) => {
      init[item.id] = String(item.qty_actual ?? item.qty_order);
    });
    setEditQty(init);
  }, [initialItems]);

  async function searchInventoryToAdd(q: string) {
    setAddSearch(q);
    if (!q.trim() || !activeChamber) {
      setAddResults([]);
      return;
    }
    setAddSearching(true);
    // Find existing inventory_ids in the DO to exclude
    const existingInvIds = new Set(
      items.filter((i) => !deletedIds.has(i.id)).map((i) => i.inventory_id),
    );
    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber.id,
      search: q,
      owner_id: order.owner_id,
      include_recommendation: 'true',
      limit: '15',
      with_product: 'true',
      with_category: 'true',
      with_slot: 'true',
    });
    const available = (data || []).filter(
      (i: any) => i.qty - (i.reserved_qty || 0) > 0 && !existingInvIds.has(i.id),
    );
    setAddResults(available);
    setAddSearching(false);
  }

  function toggleAddItem(inv: any) {
    setAddSelectedItems((prev) => {
      const exists = prev.find((i) => i.id === inv.id);
      if (exists) return prev.filter((i) => i.id !== inv.id);
      return [...prev, { ...inv, qty_order: inv.qty - (inv.reserved_qty || 0) }];
    });
  }

  function updateAddItemQty(invId: string, qty: number) {
    setAddSelectedItems((prev) => prev.map((i) => (i.id === invId ? { ...i, qty_order: qty } : i)));
  }

  function markDeleted(itemId: string) {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.add(itemId);
      return next;
    });
  }

  function unmarkDeleted(itemId: string) {
    setDeletedIds((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }

  async function handleSave() {
    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSave();
      return;
    }
    const changeSummaryLines: string[] = [];
    for (const item of items) {
      if (deletedIds.has(item.id)) {
        const qtyActual = item.qty_actual ?? 0;
        if (qtyActual > 0) {
          changeSummaryLines.push(
            `🗑️ ${item.product_name || item.serial_no}: item dihapus, stok +${qtyActual} dikembalikan`,
          );
        }
        continue;
      }
      const newQtyStr = editQty[item.id];
      if (newQtyStr === undefined) continue;
      const newQty = parseInt(newQtyStr) || 0;
      const oldQty = item.qty_actual ?? item.qty_order;
      const diff = newQty - oldQty;
      if (diff === 0) continue;
      const arah = diff > 0 ? `stok berkurang ${diff} lagi` : `stok kembali ${Math.abs(diff)}`;
      const vsOrder =
        newQty > item.qty_order
          ? ` (LEBIH ${newQty - item.qty_order} dari qty perintah ${item.qty_order})`
          : newQty < item.qty_order
            ? ` (KURANG ${item.qty_order - newQty} dari qty perintah ${item.qty_order})`
            : '';
      changeSummaryLines.push(
        `✏️ ${item.product_name || item.serial_no}: ${oldQty} → ${newQty}, ${arah}${vsOrder}`,
      );
    }

    const confirmMsg =
      changeSummaryLines.length > 0
        ? `Perubahan berikut akan langsung mempengaruhi stok inventory:\n\n${changeSummaryLines.join('\n')}\n\nLanjutkan simpan?`
        : 'Simpan perubahan DO? Perubahan ini akan langsung mempengaruhi stok inventory.';

    if (!confirm(confirmMsg)) return;
    setSaving(true);
    const logs: string[] = [];

    try {
      const userId = (session?.user as any)?.id;

      // ── 1. Hapus item yang ditandai deleted ──
      for (const itemId of Array.from(deletedIds)) {
        const item = items.find((i) => i.id === itemId);
        if (!item) continue;

        const qtyActual = item.qty_actual ?? 0;

        if (qtyActual > 0 && item.inventory_id) {
          // Kembalikan stok ke inventory (tambah qty)
          const invArr = await apiGet('/api/inventory', { id: item.inventory_id, limit: '1' });
          const inv = invArr?.[0];

          if (!inv) {
            alert(
              `⚠️ Baris inventory untuk "${item.product_name || item.serial_no}" (${item.address || '-'}) sudah tidak ditemukan di database — kemungkinan data lama sebelum perbaikan sistem.\n\nStok sejumlah ${qtyActual} TIDAK BISA dikembalikan otomatis. Silakan lakukan penyesuaian stok manual (menu Stock Opname / Adjustment) untuk barang ini terlebih dahulu, baru hapus item DO ini.`,
            );
            setSaving(false);
            return;
          }

          const newQty = (inv.qty || 0) + qtyActual;
          await apiPatch('/api/inventory', {
            id: item.inventory_id,
            qty: newQty,
            updated_at: new Date().toISOString(),
          });

          // Catat transaksi pengembalian (ADJ)
          await apiPost('/api/transactions', {
            type: 'ADJ',
            serial_no: item.serial_no,
            inventory_id: item.inventory_id,
            product_name: item.product_name,
            category_id: item.category_id,
            sku: item.sku || null,
            qty: qtyActual,
            unit: item.unit,
            address: item.address,
            qty_before: inv.qty || 0,
            qty_after: newQty,
            adj_type: 'Edit DO',
            notes: `Pengembalian stok dari edit DO ${order.do_number} — item dihapus`,
            warehouse: warehouseCode,
            created_by: userId,
            chamber_id: activeChamber?.id,
          });

          // Update pallet_slot stats
          await updateSlotStats(item.inventory_id);
          logs.push(`✅ Kembalikan ${qtyActual} stok ${item.product_name} (${item.address})`);
        }

        // Release reserved jika masih ada
        if (item.is_reserved && item.inventory_id && item.qty_order > 0) {
          await rpc('release_inventory_reserve', {
            p_inventory_id: item.inventory_id,
            p_qty_release: item.qty_order,
          });
        }

        // Hapus item dari DO
        await apiDelete('/api/delivery-order-items', { id: itemId });
        logs.push(`🗑️ Item dihapus dari DO: ${item.product_name}`);
      }

      // ── 2. Update qty item yang diubah ──
      for (const item of items) {
        if (deletedIds.has(item.id)) continue;
        const newQtyStr = editQty[item.id];
        if (newQtyStr === undefined) continue;
        const newQty = parseInt(newQtyStr) || 0;
        // PENTING: baseline harus sama dengan nilai yang di-prefill ke input
        // (lihat useEffect init editQty: item.qty_actual ?? item.qty_order).
        // Kalau di sini pakai fallback 0 sementara input di-prefill qty_order,
        // maka item dengan qty_actual null akan selalu dianggap "berubah"
        // walau user tidak mengedit apa pun, dan stok ikut terpotong salah.
        const oldQty = item.qty_actual ?? item.qty_order;
        const diff = newQty - oldQty;

        if (diff === 0) continue;

        if (item.inventory_id) {
          // Dapatkan stok inventory saat ini
          const invArr = await apiGet('/api/inventory', { id: item.inventory_id, limit: '1' });
          const inv = invArr?.[0];

          if (!inv) {
            alert(
              `⚠️ Baris inventory untuk "${item.product_name || item.serial_no}" (${item.address || '-'}) sudah tidak ditemukan di database — kemungkinan data lama sebelum perbaikan sistem.\n\nQty realisasi TIDAK BISA direvisi otomatis karena stok tidak bisa direkonsiliasi. Silakan lakukan penyesuaian stok manual (menu Stock Opname / Adjustment) untuk barang ini terlebih dahulu.`,
            );
            setSaving(false);
            return;
          }

          const newInvQty = (inv.qty || 0) - diff;
          if (newInvQty < 0) {
            alert(`Stok ${item.product_name} tidak mencukupi. Stok tersedia: ${inv.qty}`);
            setSaving(false);
            return;
          }

          await apiPatch('/api/inventory', {
            id: item.inventory_id,
            qty: newInvQty,
            updated_at: new Date().toISOString(),
          });

          // Catat transaksi adjustment
          await apiPost('/api/transactions', {
            type: 'ADJ',
            serial_no: item.serial_no,
            inventory_id: item.inventory_id,
            product_name: item.product_name,
            category_id: item.category_id,
            sku: item.sku || null,
            qty: Math.abs(diff),
            unit: item.unit,
            address: item.address,
            qty_before: inv.qty || 0,
            qty_after: newInvQty,
            adj_type: 'Edit DO',
            notes: `Edit qty DO ${order.do_number}: ${oldQty} → ${newQty}`,
            warehouse: warehouseCode,
            created_by: userId,
            chamber_id: activeChamber?.id,
          });

          await updateSlotStats(item.inventory_id);
          logs.push(
            `✏️ Update qty ${item.product_name}: ${oldQty} → ${newQty} (stok: ${inv.qty} → ${newInvQty})`,
          );
        }

        // Update item DO
        const newStatus = itemStatusFromQty(item.qty_order, newQty);
        await apiPatch('/api/delivery-order-items', {
          id: item.id,
          qty_actual: newQty,
          status: newStatus,
        });
      }

      // ── 3. Tambah item baru ──
      for (const inv of addSelectedItems) {
        const qtyToTake = inv.qty_order;
        if (!qtyToTake || qtyToTake <= 0) continue;

        // Cek stok
        const currentInvArr = await apiGet('/api/inventory', { id: inv.id, limit: '1' });
        const currentInv = currentInvArr?.[0];

        if (!currentInv) continue;
        const available = (currentInv.qty || 0) - (currentInv.reserved_qty || 0);
        if (qtyToTake > available) {
          alert(`Stok ${inv.product_name} tidak mencukupi. Tersedia: ${available} ${inv.unit}`);
          setSaving(false);
          return;
        }

        // Kurangi stok
        const newInvQty = (currentInv.qty || 0) - qtyToTake;
        await apiPatch('/api/inventory', {
          id: inv.id,
          qty: newInvQty,
          updated_at: new Date().toISOString(),
        });

        // Catat transaksi OUT
        await apiPost('/api/transactions', {
          type: 'OUT',
          serial_no: inv.serial_no,
          inventory_id: inv.id,
          product_name: inv.product_name,
          category_id: inv.category_id,
          sku: inv.sku || null,
          qty: qtyToTake,
          unit: inv.unit,
          address: inv.address,
          recipient: order.recipient,
          do_number: order.do_number,
          notes: `Tambah item dari edit DO ${order.do_number}`,
          warehouse: warehouseCode,
          created_by: userId,
          chamber_id: activeChamber?.id,
        });

        // Insert item ke DO
        await apiPost('/api/delivery-order-items', {
          do_id: order.id,
          inventory_id: inv.id,
          serial_no: inv.serial_no,
          product_name: inv.product_name,
          category_id: inv.category_id,
          sku: inv.sku || null,
          address: inv.address,
          exp_date: inv.exp_date || null,
          qty_order: qtyToTake,
          qty_actual: qtyToTake,
          unit: inv.unit,
          status: 'ok',
          is_reserved: false,
        });

        await updateSlotStats(inv.id);
        logs.push(`➕ Tambah ${qtyToTake} ${inv.unit} ${inv.product_name} (${inv.address})`);
      }

      // Tandai DO sebagai di-edit (update timestamp)
      await apiPatch('/api/delivery-orders', {
        id: order.id,
        notes: [order.notes, `[EDITED ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}]`]
          .filter(Boolean)
          .join(' '),
      });

      setChangeLog(logs);
      onSaved();
    } catch (err: any) {
      alert('Terjadi error: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,.8)' }}
    >
      <div
        className="rounded-xl w-full flex flex-col"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          maxWidth: '900px',
          maxHeight: '90vh',
          margin: '0 16px',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-4 flex-shrink-0"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <div>
            <div
              className="font-bold text-sm tracking-widest uppercase"
              style={{ color: 'var(--text)' }}
            >
              Edit DO — {order.do_number}
            </div>
            <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
              Penerima: {order.recipient} · Perubahan akan mempengaruhi stok inventory
            </div>
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded text-sm"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            ✕ Tutup
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* ── Tabel item existing ── */}
          <div>
            <div
              className="text-[11px] uppercase tracking-widest font-bold mb-2"
              style={{ color: 'var(--dim)' }}
            >
              Item dalam DO ({items.filter((i) => !deletedIds.has(i.id)).length} aktif,{' '}
              {deletedIds.size} akan dihapus)
            </div>
            <div
              className="rounded-lg overflow-hidden"
              style={{ border: '1px solid var(--border)' }}
            >
              <table className="w-full text-xs">
                <thead>
                  <tr
                    style={{
                      background: 'var(--header)',
                      borderBottom: '2px solid var(--border)',
                    }}
                  >
                    {[
                      'Produk',
                      'Alamat',
                      'SKU',
                      'Qty Perintah',
                      'Qty Realisasi (edit)',
                      'Stok Tersedia',
                      'Aksi',
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--text2)' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-3 py-6 text-center"
                        style={{ color: 'var(--dim)' }}
                      >
                        Tidak ada item
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => {
                      const isDeleted = deletedIds.has(item.id);
                      const currentQtyStr = editQty[item.id] ?? '';
                      const currentQty = parseInt(currentQtyStr) || 0;
                      // Samakan dengan baseline prefill (item.qty_actual ?? item.qty_order)
                      // supaya badge selisih tidak muncul untuk item yang belum diubah.
                      const oldQty = item.qty_actual ?? item.qty_order;
                      const diff = currentQty - oldQty;

                      return (
                        <tr
                          key={item.id}
                          style={{
                            borderBottom: '1px solid rgba(13,48,85,.4)',
                            opacity: isDeleted ? 0.4 : 1,
                            background: isDeleted ? 'rgba(255,92,53,.04)' : 'transparent',
                          }}
                        >
                          <td
                            className="px-3 py-2 font-semibold truncate"
                            style={{ color: 'var(--text)' }}
                          >
                            <div className="truncate">{item.product_name}</div>
                            {item.serial_no && (
                              <div
                                className="text-[11px] font-sans"
                                style={{ color: 'var(--dim)' }}
                              >
                                {item.serial_no}
                              </div>
                            )}
                          </td>
                          <td
                            className="px-3 py-2 font-sans text-[11px]"
                            style={{ color: 'var(--accent)' }}
                          >
                            {item.address || '—'}
                          </td>
                          <td
                            className="px-3 py-2 font-sans text-[11px]"
                            style={{ color: 'var(--text)' }}
                          >
                            {item.sku || '—'}
                          </td>
                          <td className="px-3 py-2 text-center font-semibold">{item.qty_order}</td>
                          <td className="px-3 py-2">
                            {!isDeleted ? (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={currentQtyStr}
                                  onChange={(e) =>
                                    setEditQty((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value.replace(/[^0-9]/g, ''),
                                    }))
                                  }
                                  className="form-input text-center py-0.5"
                                  style={{ width: '72px', border: '1px solid var(--br)' }}
                                />
                                {diff !== 0 && (
                                  <span
                                    className="text-[11px] font-sans font-bold"
                                    style={{
                                      color: diff > 0 ? 'var(--accent3)' : 'var(--accent2)',
                                    }}
                                  >
                                    {diff > 0 ? `+${diff}` : diff}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px]" style={{ color: 'var(--accent3)' }}>
                                AKAN DIHAPUS
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <InventoryStockBadge inventoryId={item.inventory_id} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── Tambah Item Baru ── */}
          <div>
            <div
              className="text-[11px] uppercase tracking-widest font-bold mb-2"
              style={{ color: 'var(--accent)' }}
            >
              ➕ Tambah Item Baru
            </div>
            <input
              value={addSearch}
              onChange={(e) => searchInventoryToAdd(e.target.value)}
              placeholder="Cari serial / produk / alamat untuk ditambah..."
              className="form-input w-full mb-2"
              autoComplete="off"
            />
            {addSearching && (
              <div className="text-xs py-2" style={{ color: 'var(--dim)' }}>
                Mencari...
              </div>
            )}
            {addResults.length > 0 && (
              <div
                className="space-y-1.5 max-h-48 overflow-y-auto mb-2 rounded-lg p-2"
                style={{ border: '1px solid var(--border)' }}
              >
                {addResults.map((inv: any) => {
                  const avail = inv.qty - (inv.reserved_qty || 0);
                  const isSelected = addSelectedItems.some((i) => i.id === inv.id);
                  const remaining = getRemainingDays(inv.exp_date);
                  const expColor =
                    remaining === null
                      ? 'var(--dim)'
                      : remaining < 0
                        ? 'var(--accent3)'
                        : remaining <= 30
                          ? '#f97316'
                          : remaining <= 90
                            ? 'var(--warn)'
                            : 'var(--accent2)';

                  return (
                    <div
                      key={inv.id}
                      onClick={() => toggleAddItem(inv)}
                      className="flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all"
                      style={{
                        background: isSelected ? 'rgba(0,255,157,.07)' : 'var(--panel)',
                        border: `1px solid ${isSelected ? 'rgba(0,255,157,.4)' : 'var(--border)'}`,
                      }}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-sans text-xs" style={{ color: 'var(--accent)' }}>
                            {inv.serial_no}
                          </span>
                          {inv.sku && (
                            <span
                              className="font-sans text-[11px] px-1.5 py-0.5 rounded"
                              style={{
                                background: 'rgba(255,194,53,.1)',
                                border: '1px solid rgba(255,194,53,.25)',
                                color: 'var(--warn)',
                              }}
                            >
                              {inv.sku}
                            </span>
                          )}
                          <span className="font-semibold text-sm truncate">{inv.product_name}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                          <span style={{ color: 'var(--dim)' }}>
                            Exp:{' '}
                            <span style={{ color: expColor }}>{formatExpDate(inv.exp_date)}</span>
                          </span>
                        </div>
                      </div>
                      <span
                        className="font-sans text-xs px-2 py-0.5 rounded whitespace-nowrap"
                        style={{
                          background: 'rgb(var(--accent-rgb) / .1)',
                          color: 'var(--accent)',
                        }}
                      >
                        {inv.address}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--dim)' }}>
                        {avail} {inv.unit}
                      </span>
                      {isSelected && <span style={{ color: 'var(--accent2)' }}>✓</span>}
                    </div>
                  );
                })}
              </div>
            )}

            {addSelectedItems.length > 0 && (
              <div
                className="rounded-lg overflow-hidden"
                style={{ border: '1px solid rgba(0,255,157,.2)' }}
              >
                <div
                  className="px-3 py-2 text-[11px] font-bold uppercase tracking-widest"
                  style={{
                    background: 'rgba(0,255,157,.06)',
                    color: 'var(--accent2)',
                  }}
                >
                  Item akan ditambahkan ({addSelectedItems.length})
                </div>
                <div className="p-2 space-y-1.5">
                  {addSelectedItems.map((inv: any) => {
                    const avail = inv.qty - (inv.reserved_qty || 0);
                    return (
                      <div
                        key={inv.id}
                        className="flex items-center gap-3 p-2 rounded"
                        style={{
                          background: 'rgba(0,255,157,.04)',
                          border: '1px solid rgba(0,255,157,.15)',
                        }}
                      >
                        <span className="text-xs font-semibold flex-1">{inv.product_name}</span>
                        <span className="text-[11px] font-sans" style={{ color: 'var(--accent)' }}>
                          {inv.address}
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                            Qty:
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={inv.qty_order}
                            onChange={(e) =>
                              updateAddItemQty(inv.id, parseInt(e.target.value) || 1)
                            }
                            className="form-input text-center py-0.5"
                            style={{ width: '60px' }}
                          />
                          <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                            / {avail} tersedia
                          </span>
                        </div>
                        <button
                          onClick={() => toggleAddItem(inv)}
                          className="text-[11px] px-1.5 py-0.5 rounded"
                          style={{
                            color: 'var(--accent3)',
                            border: '1px solid rgba(255,92,53,.3)',
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Change log */}
          {changeLog.length > 0 && (
            <div
              className="rounded-lg p-3 space-y-1"
              style={{
                background: 'rgba(0,255,157,.04)',
                border: '1px solid rgba(0,255,157,.2)',
              }}
            >
              <div
                className="text-[11px] uppercase font-bold tracking-widest mb-2"
                style={{ color: 'var(--accent2)' }}
              >
                ✅ Perubahan Berhasil Disimpan
              </div>
              {changeLog.map((log, i) => (
                <div key={i} className="text-xs" style={{ color: 'var(--dim)' }}>
                  {log}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex gap-2 px-5 py-4 flex-shrink-0"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <button
            onClick={handleSave}
            disabled={
              saving ||
              (deletedIds.size === 0 &&
                addSelectedItems.length === 0 &&
                Object.entries(editQty).every(([itemId, qtyStr]) => {
                  const item = items.find((i) => i.id === itemId);
                  return !item || parseInt(qtyStr) === (item.qty_actual ?? item.qty_order);
                }))
            }
            className="flex-1 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'var(--header)',
              border: '1px solid var(--text)',
              color: 'var(--text2)',
              opacity:
                saving ||
                (deletedIds.size === 0 &&
                  addSelectedItems.length === 0 &&
                  Object.entries(editQty).every(([itemId, qtyStr]) => {
                    const item = items.find((i) => i.id === itemId);
                    return !item || parseInt(qtyStr) === (item.qty_actual ?? item.qty_order);
                  }))
                  ? 0.5
                  : 1,
            }}
          >
            {saving ? 'Menyimpan & update stok...' : '✓ Simpan Perubahan'}
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-md text-sm"
            style={{ border: '1px solid var(--border)', color: 'var(--br)' }}
          >
            Batal
          </button>
        </div>
      </div>

      {opnameGate.warning && opnameGate.session && (
        <OpnameInProgressDialog
          sessionCode={opnameGate.session.session_code}
          onCancel={opnameGate.cancelWarning}
          onProceedAnyway={() => {
            opnameGate.confirmProceed();
            pendingActionRef.current?.();
          }}
        />
      )}
    </div>
  );
}

// Helper: update pallet_slot stats after inventory change
async function updateSlotStats(inventoryId: string) {
  try {
    const invArr = await apiGet('/api/inventory', { id: inventoryId, limit: '1' });
    const inv = invArr?.[0];
    if (!inv?.slot_id) return;

    const slotItems = await apiGet('/api/inventory', { slot_id: inv.slot_id });

    const itemCount = slotItems?.length || 0;
    const totalQty = slotItems?.reduce((sum: number, i: any) => sum + (i.qty || 0), 0) || 0;

    await apiPatch('/api/pallet-slots', {
      id: inv.slot_id,
      item_count: itemCount,
      total_qty: totalQty,
    });
  } catch (_) {}
}

// Badge yang lazy-load stok inventory
function InventoryStockBadge({ inventoryId }: { inventoryId: string | null }) {
  const [stock, setStock] = useState<number | null>(null);
  useEffect(() => {
    if (!inventoryId) return;
    apiGet('/api/inventory', { id: inventoryId, limit: '1' }).then((data: any) => {
      if (data?.[0]) setStock(data[0].qty);
    });
  }, [inventoryId]);

  if (!inventoryId) return <span style={{ color: 'var(--dim)' }}>—</span>;
  if (stock === null)
    return (
      <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
        ...
      </span>
    );
  return (
    <span
      className="text-[11px] font-sans font-bold px-1.5 py-0.5 rounded"
      style={{
        background: stock > 0 ? 'rgba(0,255,157,.1)' : 'rgba(255,92,53,.1)',
        color: stock > 0 ? 'var(--accent2)' : 'var(--accent3)',
        border: `1px solid ${stock > 0 ? 'rgba(0,255,157,.3)' : 'rgba(255,92,53,.3)'}`,
      }}
    >
      {stock} sisa
    </span>
  );
}

// ─── Main Component ──────────────────────────────────────────
export default function DeliveryOrderPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, warehouseCode, userRole } = useChamber();
  const isOperator = userRole === 'operator';
  const addItemsSubmittingRef = useRef(false);
  const latestChamberRequestRef = useRef<string | null>(null);

  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [activeOrder, setActive] = useState<DeliveryOrder | null>(null);
  const [items, setItems] = useState<DeliveryOrderItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Buffer lokal untuk input qty realisasi saat tahap validasi (status
  // "issued"). Dulu setiap keystroke langsung PATCH ke server (updateQtyActual
  // dipanggil di onChange) -- sekarang input diketik ke buffer ini dulu, baru
  // dikirim & divalidasi (pop-up konfirmasi kalau beda dari qty perintah)
  // saat user selesai mengetik (onBlur), lewat commitQtyActual().
  const [qtyActualDraft, setQtyActualDraft] = useState<Record<string, string>>({});

  // Peta berat_per_carton per SKU (lowercased), dipakai untuk estimasi total
  // berat kiriman di ringkasan, print Job Order, dan export Excel. Dimuat
  // sekali per sesi halaman — kalau ada produk yang datanya belum lengkap,
  // baris itu otomatis dilewati dan dihitung sebagai estimasi parsial (lihat
  // estimateRowsWeightKg di lib/unitConversion.ts).
  const [beratPerCartonBySku, setBeratPerCartonBySku] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    (async () => {
      const allProducts = await apiGet('/api/products', { limit: '100' });
      const map = new Map<string, number>();
      for (const p of allProducts || []) {
        if (p.sku && p.berat_per_carton != null) {
          map.set(String(p.sku).trim().toLowerCase(), Number(p.berat_per_carton));
        }
      }
      setBeratPerCartonBySku(map);
    })();
  }, []);

  useEffect(() => {
    const locationId = activeChamber?.location_id;
    if (!locationId) return;
    (async () => {
      try {
        // Hanya pemilik yang terdaftar di lokasi chamber aktif.
        const rows: Owner[] =
          (await apiGet('/api/owners', { active: 'true', location_id: locationId })) || [];
        setOwners(rows);
        setDoOwnerId((cur) =>
          cur && rows.some((o) => o.id === cur)
            ? cur
            : rows.find((o) => o.is_default)?.id || rows[0]?.id || '',
        );
      } catch (err) {
        console.warn('Gagal memuat pemilik barang:', err);
      }
    })();
  }, [activeChamber?.location_id]);

  // Edit DO modal
  const [showEditModal, setShowEditModal] = useState(false);

  // Form buat DO baru
  const [showForm, setShowForm] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [pickupDate, setPickupDate] = useState('');
  const [doNotes, setDoNotes] = useState('');
  const [signatureName, setSignature] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  const [doOwnerId, setDoOwnerId] = useState('');
  const ownerCodeOf = (ownerId?: string | null) => owners.find((o) => o.id === ownerId)?.code ?? '';

  // Tambah item ke DO (tab: manual / import / chamber)
  const [addItemTab, setAddItemTab] = useState<'manual' | 'import' | 'chamber'>('manual');
  const [itemSearch, setItemSearch] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [selectedItems, setSelectedItems] = useState<any[]>([]);

  // ── State import Excel ──
  const [importLoading, setImportLoading] = useState(false);
  const [importPreview, setImportPreview] = useState<ImportPreviewRow[]>([]);
  const [importError, setImportError] = useState<string>('');
  const [importDragging, setImportDragging] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);

  // Filter & search
  const [searchDO, setSearchDO] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [orderPage, setOrderPage] = useState(1);
  const [orderTotal, setOrderTotal] = useState(0);

  // ── State multi-chamber ──
  const [showChamberModal, setShowChamberModal] = useState(false);
  const [otherChambers, setOtherChambers] = useState<{ id: string; name: string }[]>([]);
  const [selectedOtherChamber, setSelectedOtherChamber] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [otherChamberSearch, setOtherChamberSearch] = useState('');
  const [otherChamberResults, setOtherChamberResults] = useState<any[]>([]);
  const [otherChamberSelected, setOtherChamberSelected] = useState<OtherChamberItem[]>([]);
  const [otherChamberLoading, setOtherChamberLoading] = useState(false);

  // ── Load orders ──
  const loadOrders = useCallback(async () => {
    if (!activeChamber) return;
    const requestedChamberId = activeChamber.id;
    const requestKey = `${requestedChamberId}:${orderPage}:${filterStatus}:${searchDO}`;
    latestChamberRequestRef.current = requestKey;
    setLoading(true);
    try {
      const filters = {
        chamber_id: requestedChamberId,
        status: filterStatus || undefined,
        search: searchDO.trim() || undefined,
      };
      const offset = (orderPage - 1) * DO_PAGE_SIZE;
      const [data, totalData] = await Promise.all([
        apiGet<DeliveryOrder[]>('/api/delivery-orders', {
          ...filters,
          limit: DO_PAGE_SIZE,
          offset,
        }),
        apiGet<{ count: number }>('/api/delivery-orders', {
          ...filters,
          count_only: 'true',
        }),
      ]);
      // Abaikan hasil kalau chamber aktif sudah berpindah sebelum request ini
      // selesai (race condition: fetch chamber lama resolve belakangan dan
      // menimpa daftar DO chamber yang sedang aktif dengan DO chamber lain).
      if (latestChamberRequestRef.current !== requestKey) return;
      setOrders(data || []);
      setOrderTotal(totalData?.count || 0);
    } finally {
      if (latestChamberRequestRef.current === requestKey) setLoading(false);
    }
  }, [activeChamber, filterStatus, orderPage, searchDO]);

  // ── Load items DO ──
  const loadItems = useCallback(async (doId: string) => {
    const data = await apiGet('/api/delivery-order-items', { do_id: doId });
    const mapped = (data || []).map((i: any) => ({
      ...i,
      source_chamber_name: i.source_chamber?.name || null,
    }));
    setItems(mapped);
    const draft: Record<string, string> = {};
    for (const i of mapped) draft[i.id] = String(i.qty_actual ?? '');
    setQtyActualDraft(draft);
  }, []);

  useEffect(() => {
    if (activeChamber) loadOrders();
  }, [activeChamber, loadOrders]);

  useEffect(() => {
    setOrderPage(1);
  }, [activeChamber, filterStatus, searchDO]);

  useEffect(() => {
    if (activeOrder) loadItems(activeOrder.id);
  }, [activeOrder, loadItems]);

  // ── Buat DO baru ──
  async function createDO() {
    if (saving) return;
    if (!recipient || !pickupDate) {
      alert('Isi penerima dan tanggal pengambilan');
      return;
    }
    if (!activeChamber) return;
    setSaving(true);

    const userId = (session?.user as any)?.id;

    let data = null;
    let lastError = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { data: doNum, error: doNumErr } = await rpc('generate_do_number', {});
        if (doNumErr || !doNum) throw doNumErr || new Error('Gagal generate nomor DO');
        const result = await apiPost('/api/delivery-orders', {
          do_number: doNum,
          status: 'draft',
          recipient,
          pickup_date: pickupDate,
          notes: doNotes || null,
          signature_name: signatureName || null,
          chamber_id: activeChamber.id,
          warehouse: warehouseCode,
          owner_id: doOwnerId || undefined,
          created_by: userId,
        });
        data = result;
        break;
      } catch (err: any) {
        lastError = err;
        const isDuplicate =
          err?.code === '23505' || /duplicate key|do_number_key/i.test(err?.message || '');
        if (!isDuplicate) break;
        await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
      }
    }

    if (!data) {
      alert('Gagal buat DO: ' + lastError?.message);
      setSaving(false);
      return;
    }

    setRecipient('');
    setPickupDate('');
    setDoNotes('');
    setSignature('');
    setShowForm(false);
    await loadOrders();
    setActive(data);
    setSaving(false);
  }

  async function searchInventory(q: string) {
    setItemSearch(q);
    if (!q.trim() || !activeChamber) {
      setSearchResults([]);
      return;
    }

    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber.id,
      search: q,
      owner_id: activeOrder?.owner_id,
      with_product: 'true',
      with_category: 'true',
      include_recommendation: 'true',
      limit: '1000',
    });

    const available = (data || []).filter((i: any) => i.qty - (i.reserved_qty || 0) > 0);
    setSearchResults(available);
  }

  function toggleSelectItem(inv: any) {
    setSelectedItems((prev) => {
      const exists = prev.find((i) => i.id === inv.id);
      if (exists) return prev.filter((i) => i.id !== inv.id);
      return [...prev, { ...inv, qty_order: inv.qty }];
    });
  }

  function updateSelectedQty(invId: string, qty: number) {
    setSelectedItems((prev) => prev.map((i) => (i.id === invId ? { ...i, qty_order: qty } : i)));
  }

  // ── Tambah item manual ke DO ──
  async function addItemsToDO() {
    if (!activeOrder || selectedItems.length === 0) return;
    if (addItemsSubmittingRef.current) return;
    addItemsSubmittingRef.current = true;
    setSaving(true);

    try {
      for (const item of selectedItems) {
        const reserveResult = await rpc('reserve_inventory', {
          p_inventory_id: item.id,
          p_qty_reserve: item.qty_order,
        });

        const result = reserveResult.data as { success: boolean; message?: string };
        if (!result?.success) {
          alert(`Gagal reserve stok ${item.product_name}: ${result?.message}`);
          return;
        }

        await apiPost('/api/delivery-order-items', {
          do_id: activeOrder.id,
          inventory_id: item.id,
          serial_no: item.serial_no,
          product_name: item.product_name,
          category_id: item.category_id,
          sku: (item as any).sku || null,
          address: item.address,
          exp_date: item.exp_date || null,
          qty_order: item.qty_order,
          unit: item.unit,
          status: 'pending',
          is_reserved: true,
        });

        // Hapus item yang sudah berhasil ditambahkan supaya kalau ada kegagalan
        // di item berikutnya (dan user retry), item ini tidak ikut ter-duplikasi.
        setSelectedItems((prev) => prev.filter((i) => i.id !== item.id));
      }

      setItemSearch('');
      setSearchResults([]);
      await loadItems(activeOrder.id);
    } catch (err: any) {
      alert('Gagal menambahkan item ke DO: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
      addItemsSubmittingRef.current = false;
    }
  }

  // ── Hapus item dari DO ──
  async function removeItem(itemId: string) {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;

    if (item.is_reserved && item.inventory_id) {
      await rpc('release_inventory_reserve', {
        p_inventory_id: item.inventory_id,
        p_qty_release: item.qty_order,
      });
    }

    await apiDelete('/api/delivery-order-items', { id: itemId });
    await loadItems(activeOrder!.id);
  }

  // ── Ketik qty aktual (buffer lokal saja, belum dikirim ke server) ──
  function draftQtyActual(itemId: string, val: string) {
    setQtyActualDraft((prev) => ({ ...prev, [itemId]: val }));
  }

  // ── Commit qty aktual saat validasi (dipanggil saat blur / selesai ketik) ──
  // Kalau qty realisasi beda dari qty perintah (kurang ATAUPUN lebih), minta
  // konfirmasi dulu sebelum disimpan -- supaya kelebihan/kekurangan qty tidak
  // kebablasan tersimpan tanpa disadari user.
  async function commitQtyActual(itemId: string, qtyOrder: number) {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;

    const val = qtyActualDraft[itemId] ?? '';
    const qtyActual = val === '' ? null : parseInt(val, 10);
    const prevQtyActual = item.qty_actual ?? null;

    // Tidak berubah dari nilai tersimpan -> tidak perlu apa-apa
    if (qtyActual === prevQtyActual) return;

    if (qtyActual !== null && qtyActual !== qtyOrder) {
      const selisih = qtyActual - qtyOrder;
      const ident = `${item.product_name || item.serial_no || 'barang tanpa nama'} — Serial: ${
        item.serial_no || '-'
      } — Alamat: ${item.address || '-'}`;
      const pesan =
        selisih > 0
          ? `${ident}\n\nQty realisasi (${qtyActual}) LEBIH BESAR ${selisih} dari qty perintah (${qtyOrder}).\n\nLanjutkan simpan qty ini?`
          : `${ident}\n\nQty realisasi (${qtyActual}) KURANG ${Math.abs(selisih)} dari qty perintah (${qtyOrder}).\n\nLanjutkan simpan qty ini?`;
      if (!confirm(pesan)) {
        // Batal -> kembalikan buffer ke nilai tersimpan terakhir
        setQtyActualDraft((prev) => ({ ...prev, [itemId]: String(prevQtyActual ?? '') }));
        return;
      }
    }

    const status = itemStatusFromQty(qtyOrder, qtyActual);
    await apiPatch('/api/delivery-order-items', { id: itemId, qty_actual: qtyActual, status });
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, qty_actual: qtyActual, status } : i)),
    );
  }

  // ── Validasi selesai (issued → validated) ──
  async function validateOrder() {
    if (!activeOrder) return;
    const pending = items.filter((i) => i.status === 'pending').length;
    if (pending > 0 && !confirm(`Masih ada ${pending} item belum divalidasi. Lanjutkan?`)) return;
    setSaving(true);
    try {
      const userId = (session?.user as any)?.id;
      await apiPatch('/api/delivery-orders', {
        id: activeOrder.id,
        status: 'validated',
        validated_by: userId,
        validated_at: new Date().toISOString(),
      });
      await loadOrders();
      setActive((prev) => (prev ? { ...prev, status: 'validated' } : null));
    } catch (err: any) {
      alert('Gagal validasi DO: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  // ── Eksekusi barang keluar (validated → executed) ──
  // Semua item diproses di backend dalam SATU transaksi database
  // (lihat /api/delivery-orders/execute). Kalau ada item yang gagal
  // (mis. constraint FK, stok tidak cukup), SELURUH transaksi otomatis
  // di-rollback oleh Postgres -- tidak ada lagi kondisi sebagian barang
  // sudah keluar dari sistem sementara sebagian lain gagal & tidak bisa
  // dikembalikan.
  async function executeOrder() {
    if (!activeOrder) return;
    if (!confirm('Eksekusi DO ini? Barang akan keluar dari sistem sesuai qty realisasi.')) return;
    setSaving(true);
    try {
      await apiPost('/api/delivery-orders/execute', { do_id: activeOrder.id });

      await loadOrders();
      setActive((prev) => (prev ? { ...prev, status: 'executed' } : null));
      alert('✅ DO berhasil dieksekusi!');
    } catch (err: any) {
      alert(
        'Gagal eksekusi DO: ' +
          (err?.message || String(err)) +
          '\n\nKarena seluruh proses berjalan dalam satu transaksi, TIDAK ADA barang yang keluar dari sistem akibat kegagalan ini — stok aman seperti semula. Perbaiki penyebabnya lalu coba eksekusi ulang.',
      );
    } finally {
      setSaving(false);
    }
  }

  // ── Terbitkan DO (draft → issued) ──
  async function issueOrder() {
    if (!activeOrder) return;
    if (items.length === 0) {
      alert('Tambahkan minimal 1 item sebelum menerbitkan DO');
      return;
    }
    setSaving(true);
    try {
      await apiPatch('/api/delivery-orders', {
        id: activeOrder.id,
        status: 'issued',
      });
      await loadOrders();
      setActive((prev) => (prev ? { ...prev, status: 'issued' } : null));
    } catch (err: any) {
      alert('Gagal menerbitkan DO: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  // ── Batalkan DO ──
  async function cancelOrder() {
    if (!activeOrder) return;
    if (!confirm('Batalkan DO ini? Stok yang direservasi akan dikembalikan.')) return;
    setSaving(true);
    try {
      for (const item of items) {
        if (item.is_reserved && item.inventory_id && item.qty_order > 0) {
          await rpc('release_inventory_reserve', {
            p_inventory_id: item.inventory_id,
            p_qty_release: item.qty_order,
          });
        }
      }

      await apiPatch('/api/delivery-orders', {
        id: activeOrder.id,
        status: 'cancelled',
      });

      await loadOrders();
      setActive((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
    } catch (err: any) {
      alert('Gagal membatalkan DO: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  // ──────────────────────────────────────────────────────────
  // MULTI-CHAMBER
  // ──────────────────────────────────────────────────────────

  async function openChamberModal() {
    if (!activeChamber) return;
    const data = await apiGet('/api/chambers', {
      location_id: activeChamber.location_id,
      exclude_id: activeChamber.id,
    });
    setOtherChambers(data || []);
    setSelectedOtherChamber(null);
    setOtherChamberResults([]);
    setOtherChamberSelected([]);
    setOtherChamberSearch('');
    setShowChamberModal(true);
  }

  async function selectOtherChamber(chamber: { id: string; name: string }) {
    setSelectedOtherChamber(chamber);
    setOtherChamberResults([]);
    setOtherChamberSearch('');
  }

  async function searchOtherChamberInventory(q: string) {
    setOtherChamberSearch(q);
    if (!q.trim() || !selectedOtherChamber) {
      setOtherChamberResults([]);
      return;
    }
    setOtherChamberLoading(true);
    const data = await apiGet('/api/inventory', {
      chamber_id: selectedOtherChamber.id,
      search: q,
      owner_id: activeOrder?.owner_id,
      with_product: 'true',
      with_category: 'true',
      include_recommendation: 'true',
      limit: '50',
    });

    const available = (data || []).filter((i: any) => i.qty - (i.reserved_qty || 0) > 0);
    setOtherChamberResults(available);
    setOtherChamberLoading(false);
  }

  function toggleOtherChamberItem(inv: any) {
    if (!selectedOtherChamber) return;
    setOtherChamberSelected((prev) => {
      const exists = prev.find((i) => i.inventory_id === inv.id);
      if (exists) return prev.filter((i) => i.inventory_id !== inv.id);
      return [
        ...prev,
        {
          id: inv.id,
          inventory_id: inv.id,
          product_name: inv.product_name,
          serial_no: inv.serial_no || null,
          sku: inv.sku || null,
          address: inv.address,
          exp_date: inv.exp_date || null,
          qty: inv.qty,
          reserved_qty: inv.reserved_qty || 0,
          unit: inv.unit,
          category_id: inv.category_id || null,
          chamber_id: selectedOtherChamber.id,
          chamber_name: selectedOtherChamber.name,
          qty_order: inv.qty - (inv.reserved_qty || 0),
        },
      ];
    });
  }

  function updateOtherChamberQty(inventoryId: string, qty: number) {
    setOtherChamberSelected((prev) =>
      prev.map((i) => (i.inventory_id === inventoryId ? { ...i, qty_order: qty } : i)),
    );
  }

  async function addOtherChamberItemsToDO() {
    if (!activeOrder || otherChamberSelected.length === 0) return;
    if (addItemsSubmittingRef.current) return;
    addItemsSubmittingRef.current = true;
    setSaving(true);

    try {
      for (const item of otherChamberSelected) {
        const reserveResult = await rpc('reserve_inventory', {
          p_inventory_id: item.inventory_id,
          p_qty_reserve: item.qty_order,
        });

        const result = reserveResult.data as { success: boolean; message?: string };
        if (!result?.success) {
          alert(`Gagal reserve stok ${item.product_name}: ${result?.message}`);
          return;
        }

        await apiPost('/api/delivery-order-items', {
          do_id: activeOrder.id,
          inventory_id: item.inventory_id,
          serial_no: item.serial_no,
          product_name: item.product_name,
          category_id: item.category_id,
          sku: item.sku,
          address: item.address,
          exp_date: item.exp_date,
          qty_order: item.qty_order,
          unit: item.unit,
          status: 'pending',
          is_reserved: true,
          source_chamber_id: item.chamber_id,
        });

        // Hapus item yang sudah berhasil ditambahkan supaya retry setelah
        // kegagalan tidak mengulang insert yang sudah sukses (duplikat).
        setOtherChamberSelected((prev) => prev.filter((i) => i.inventory_id !== item.inventory_id));
      }

      setOtherChamberSearch('');
      setOtherChamberResults([]);
      setShowChamberModal(false);
      await loadItems(activeOrder.id);
    } catch (err: any) {
      alert('Gagal menambahkan item ke DO: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
      addItemsSubmittingRef.current = false;
    }
  }

  // ──────────────────────────────────────────────────────────
  // IMPORT EXCEL
  // ──────────────────────────────────────────────────────────

  function resetImport() {
    setImportPreview([]);
    setImportError('');
    if (importFileRef.current) importFileRef.current.value = '';
  }

  async function handleImportFile(file: File) {
    if (!activeChamber) return;
    setImportError('');
    setImportPreview([]);
    setImportLoading(true);

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });

      if (rows.length < 2) {
        setImportError('File kosong atau tidak ada baris data.');
        setImportLoading(false);
        return;
      }

      const header = rows[0].map((h: any) =>
        String(h ?? '')
          .toLowerCase()
          .trim(),
      );
      const skuIdx = header.findIndex((h) => h.includes('sku') || h.includes('kode'));
      const nameIdx = header.findIndex(
        (h) => h.includes('nama') || h.includes('produk') || h.includes('name'),
      );
      const qtyIdx = header.findIndex(
        (h) => h.includes('qty') || h.includes('jumlah') || h.includes('kuantitas'),
      );
      const satuanIdx = header.findIndex(
        (h) => h.includes('satuan') || h.includes('unit') || h.includes('uom'),
      );

      if (skuIdx < 0 || qtyIdx < 0) {
        setImportError('Kolom SKU dan Qty wajib ada. Header yang ditemukan: ' + header.join(', '));
        setImportLoading(false);
        return;
      }

      const requests = rows
        .slice(1)
        .filter((r) => r[skuIdx] && r[qtyIdx])
        .map((r) => ({
          sku: String(r[skuIdx] ?? '').trim(),
          productName: nameIdx >= 0 ? String(r[nameIdx] ?? '').trim() : '',
          qty: Math.abs(parseFloat(String(r[qtyIdx])) || 0),
          unit: satuanIdx >= 0 ? String(r[satuanIdx] ?? 'CTN').trim() : 'CTN',
        }))
        .filter((r) => r.qty > 0);

      if (!requests.length) {
        setImportError('Tidak ada baris data valid (SKU/Qty kosong semua).');
        setImportLoading(false);
        return;
      }

      let productMap: Record<string, string> = {};
      const allProducts = await apiGet('/api/products', { limit: '10000' });

      if (allProducts) {
        for (const req of requests) {
          const reqSkuLower = req.sku.toLowerCase().trim();
          const matched = allProducts.find((p: any) => p.sku?.toLowerCase().trim() === reqSkuLower);
          if (matched) {
            productMap[req.sku.toUpperCase().trim()] = matched.id;
          }
        }
      }

      if (Object.keys(productMap).length === 0) {
        setImportError('Tidak ada SKU yang cocok di database. Periksa kembali nama SKU di Excel.');
        setImportLoading(false);
        return;
      }

      let allStock: any[] = [];
      const productIds = Object.values(productMap);
      const chunkSize = 10;
      if (productIds.length > 0) {
        for (let i = 0; i < productIds.length; i += chunkSize) {
          const chunk = productIds.slice(i, i + chunkSize);
          const data = await apiGet('/api/inventory', {
            chamber_id: activeChamber.id,
            product_ids: chunk.join(','),
            owner_id: activeOrder?.owner_id,
            limit: '10000',
          });
          if (data) allStock = [...allStock, ...data];
        }
      }

      const productIdToSku: Record<string, string> = {};
      for (const [sku, productId] of Object.entries(productMap)) {
        productIdToSku[productId] = sku;
      }

      const stockBySku: Record<string, any[]> = {};
      for (const row of allStock) {
        const sku = productIdToSku[row.product_id];
        if (!sku) continue;
        if (!stockBySku[sku]) stockBySku[sku] = [];
        const available = row.qty - (row.reserved_qty || 0);
        if (available > 0) stockBySku[sku].push({ ...row, available });
      }

      const preview: ImportPreviewRow[] = [];

      for (const req of requests) {
        const normalizedSku = req.sku.toUpperCase().trim();
        const slots = stockBySku[normalizedSku] ?? [];

        if (!slots.length) {
          preview.push({
            sku: normalizedSku,
            productName: req.productName,
            qtyRequested: req.qty,
            unit: req.unit,
            slots: [],
            status: 'not_found',
            qtyFulfilled: 0,
            qtyShortfall: req.qty,
          });
          continue;
        }

        let remaining = req.qty;
        const allocatedSlots: ImportPreviewRow['slots'] = [];

        for (const slot of slots) {
          if (remaining <= 0) break;
          const take = Math.min(remaining, slot.available);
          allocatedSlots.push({
            inventoryId: slot.id,
            address: slot.address || '—',
            serial_no: slot.serial_no || '',
            product_name: slot.product_name || req.productName,
            category_id: slot.category_id || null,
            expDate: slot.exp_date || null,
            qtyAvailable: slot.available,
            qtyTake: take,
            unit: slot.unit || req.unit,
          });
          remaining -= take;
        }

        const fulfilled = req.qty - remaining;
        const status: ImportPreviewRow['status'] =
          remaining <= 0 ? 'ok' : fulfilled > 0 ? 'partial' : 'insufficient';

        preview.push({
          sku: normalizedSku,
          productName: req.productName,
          qtyRequested: req.qty,
          unit: req.unit,
          slots: allocatedSlots,
          status,
          qtyFulfilled: fulfilled,
          qtyShortfall: remaining,
        });
      }

      setImportPreview(preview);
    } catch (err: any) {
      setImportError('Error membaca file: ' + (err?.message ?? String(err)));
    }

    setImportLoading(false);
  }

  async function commitImport() {
    if (!activeOrder || !importPreview.length) return;

    const hasItems = importPreview.some((r) => r.slots.length > 0);
    if (!hasItems) {
      alert('Tidak ada item yang bisa dimasukkan (semua SKU tidak ditemukan).');
      return;
    }

    const notFound = importPreview.filter((r) => r.status === 'not_found').length;
    const partial = importPreview.filter(
      (r) => r.status === 'partial' || r.status === 'insufficient',
    ).length;

    if (
      (notFound > 0 || partial > 0) &&
      !confirm(
        `${notFound} SKU tidak ditemukan, ${partial} SKU stok tidak cukup.\n` +
          `Item yang tersedia tetap akan ditambahkan. Lanjutkan?`,
      )
    )
      return;

    if (addItemsSubmittingRef.current) return;
    addItemsSubmittingRef.current = true;
    setSaving(true);

    const doneSlots = new Set<any>();
    let addedCount = 0;

    try {
      for (const row of importPreview) {
        for (const slot of row.slots) {
          if (slot.qtyTake <= 0) continue;

          const reserveResult = await rpc('reserve_inventory', {
            p_inventory_id: slot.inventoryId,
            p_qty_reserve: slot.qtyTake,
          });

          const result = reserveResult.data as {
            success: boolean;
            message?: string;
          };
          if (!result?.success) {
            alert(`Gagal reserve stok ${slot.product_name} di ${slot.address}: ${result.message}`);
            return;
          }

          await apiPost('/api/delivery-order-items', {
            do_id: activeOrder.id,
            inventory_id: slot.inventoryId,
            serial_no: slot.serial_no || null,
            product_name: slot.product_name,
            category_id: slot.category_id,
            sku: row.sku,
            address: slot.address,
            exp_date: slot.expDate || null,
            qty_order: slot.qtyTake,
            unit: slot.unit,
            status: 'pending',
            is_reserved: true,
          });
          doneSlots.add(slot);
          addedCount++;
        }
      }

      setImportPreview([]);
      setImportError('');
      if (importFileRef.current) importFileRef.current.value = '';
      await loadItems(activeOrder.id);
      alert(`✅ Import berhasil! ${addedCount} slot ditambahkan ke DO.`);
    } catch (err: any) {
      alert('Gagal import: ' + (err?.message || String(err)));
    } finally {
      // Sisakan hanya slot yang belum berhasil diproses, supaya kalau user
      // retry, slot yang sudah sukses tidak ikut ter-duplikasi.
      setImportPreview((prev) =>
        prev
          .map((row) => ({ ...row, slots: row.slots.filter((s: any) => !doneSlots.has(s)) }))
          .filter((row) => row.slots.length > 0),
      );
      setSaving(false);
      addItemsSubmittingRef.current = false;
    }
  }

  // ── Print surat ──
  async function printDO() {
    if (!activeOrder) return;

    const sortedItems = [...items].sort((a, b) => compareAddressNatural(a.address, b.address));

    const rows = sortedItems
      .map(
        (item, idx) => `
  <tr>
    <td style="text-align:center">${idx + 1}</td>
    <td style="font-family:monospace;font-weight:700">${item.address || '—'}</td>
    <td style="font-family:monospace">${item.sku || '—'}</td>
    <td>${item.product_name ? item.product_name.toUpperCase() : '—'}</td>
    <td style="text-align:center">${item.qty_order}</td>
    <td style="text-align:center">${item.qty_actual ?? ''}</td>
    <td>${item.unit || '—'}</td>
    <td>${formatExpDate(item.exp_date)}</td>
  </tr>
`,
      )
      .join('');

    const pickupDateFormatted = formatDateSafely(activeOrder.pickup_date);
    const createdAtFormatted = formatDateSafely(activeOrder.created_at);
    const executedAtFormatted = formatDateSafely(activeOrder.executed_at, true);

    const printTotalQtyOrdered = items.reduce((sum, i) => sum + i.qty_order, 0);
    const printTotalQtyActual = items.reduce((sum, i) => sum + (i.qty_actual ?? 0), 0);
    const { totalKg: printTotalKg, incompleteCount: printIncompleteCount } = estimateRowsWeightKg(
      items.map((i) => ({ qty: i.qty_order, unit: i.unit, sku: i.sku })),
      beratPerCartonBySku,
    );
    const weightNote =
      printTotalKg > 0
        ? `Estimasi total berat: ${printTotalKg.toLocaleString('id-ID', { maximumFractionDigits: 1 })} kg${
            printIncompleteCount > 0 ? ` (${printIncompleteCount} item belum ada data berat)` : ''
          }`
        : '';

    const win = window.open('', '_blank', 'width=1000,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Job Order — ${activeOrder.do_number}</title>
<style>
  @page { size: A4; margin: 15mm; }
  body  { font-family: Arial, sans-serif; font-size: 7pt; color: #111; line-height: 1.3; }
   .hdr  { display: flex; align-items: center; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 14px; }
  .hdr-logo { width: 64px; height: 64px; object-fit: contain; flex-shrink: 0; }
  .hdr-text { flex: 1; text-align: center; }
  .hdr-text h1 { font-size: 11pt; font-weight: 900; margin: 0 0 4px; text-transform: uppercase; }
  .hdr-text h2 { font-size: 10pt; font-weight: 700; margin: 0 0 3px; }
  .hdr-text p  { font-size: 9pt; color: #555; margin: 2px 0; }
  .info   { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; margin-bottom: 14px; font-size: 9pt; }
  .info-row { display: flex; gap: 8px; }
  .info-row .lbl { color: #555; min-width: 120px; }
  .info-row .val { font-weight: 700; }
  table   { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  th      { background: #e8e8e8; padding: 2px 3px; text-align: left; font-size: 7pt; font-weight: 600; border: 1px solid #999; }
td      { padding: 4px 5px; border: 1px solid #ccc; font-size: 7pt; }
  tfoot td { border-top: 2px solid #111; }
  .sign   { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 16px; margin-top: 20px; }
  .sign-box { text-align: center; }
 .sign-box .title { font-size: 8pt; font-weight: 700; margin-bottom: 8mm; }
  .sign-box .line  { border-top: 1px solid #111; padding-top: 4px; min-height: 8px; }
.foot   { margin-top: 4mm; font-size: 7pt; color: #888; border-top: 1px solid #ccc; padding-top: 2px; text-align: center; }
  .status-badge { display: inline-block; padding: 2px 1px; border-radius: 4px; font-size: 8pt; font-weight: 700;
    background: ${activeOrder.status === 'executed' ? '#f0fdf4' : activeOrder.status === 'cancelled' ? '#fef2f2' : '#eff6ff'};
    color: ${activeOrder.status === 'executed' ? '#047857' : activeOrder.status === 'cancelled' ? '#b91c1c' : '#1d4ed8'};
    border: 1px solid ${activeOrder.status === 'executed' ? '#86efac' : activeOrder.status === 'cancelled' ? '#fca5a5' : '#93c5fd'};
  }
</style>
</head><body>
<div class="hdr">
  <div style="width:64px"></div>
  <div class="hdr-text">
    <h1>Job Order</h1>
    <h2>Coldia WMS</h2>
    <p>No: <strong>${activeOrder.do_number}</strong> &nbsp;|&nbsp;
       Status: <span class="status-badge">${DO_STATUS[activeOrder.status]?.label}</span></p>
  </div>
  <div style="width:64px"></div>
</div>

<div class="info">
    <div class="info-row"><span class="lbl">Penerima / Tujuan</span><span class="val">: ${activeOrder.recipient}</span></div>
    <div class="info-row"><span class="lbl">Tgl Pengambilan</span><span class="val">: ${pickupDateFormatted}</span></div>
    <div class="info-row"><span class="lbl">No. DO</span><span class="val">: ${activeOrder.do_number}</span></div>
    <div class="info-row"><span class="lbl">Pemilik Barang</span><span class="val">: ${activeOrder.owner_code || ownerCodeOf(activeOrder.owner_id) || '—'}</span></div>
    <div class="info-row"><span class="lbl">Total Qty Perintah</span><span class="val">: ${printTotalQtyOrdered}</span></div>
    <div class="info-row"><span class="lbl">Total Qty Realisasi</span><span class="val">: ${printTotalQtyActual}</span></div>
</div>

${activeOrder.notes ? `<p style="font-size:8pt;margin-bottom:10px"><strong>Catatan:</strong> ${activeOrder.notes}</p>` : ''}
${weightNote ? `<p style="font-size:8pt;margin-bottom:10px;color:#555">${weightNote}</p>` : ''}

<table>
 <thead><tr>
  <th style="text-align:center;width:24px">No</th>
  <th style="text-align:center;"width:70px">Alamat</th>
  <th style="text-align:center;"width:60px">SKU</th>
  <th>Nama Produk</th>
  <th style="text-align:center;width:55px">Qty Perintah</th>
  <th style="text-align:center;width:55px">Qty Realisasi</th>
  <th style="text-align:center;"width:35px">Unit</th>
  <th style="text-align:center;width:55px">ED</th>
</tr></thead>
  <tbody>${rows}</tbody>
<tfoot>
  <tr style="background:#f9f9f9;font-weight:700;border-top:2px solid #111">
    <td colspan="4" style="text-align:right">Total</td>
    <td style="text-align:center">${items.reduce((s, i) => s + i.qty_order, 0)}</td>
    <td style="text-align:center">${items.reduce((s, i) => s + (i.qty_actual || 0), 0)}</td>
    <td colspan="2"></td>
  </tr>
</tfoot>
</table>

<div class="sign">
  <div class="sign-box">
    <div class="title">Admin IC,</div>
    <div class="line"></div>
  </div>
  <div class="sign-box">
    <div class="title">Stockkeeper,</div>
    <div class="line"></div>
  </div>
  <div class="sign-box">
    <div class="title">Checker,</div>
    <div class="line"></div>
  </div>
  <div class="sign-box">
    <div class="title">Supervisor,</div>
    <div class="line"></div>
  </div>
</div>
<div class="foot">
  Cold Storage WMS — Job Order · ${activeOrder.do_number} ·
  Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}
</div>


</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  function exportDOExcel() {
    if (!activeOrder) return;
    if (!items.length) {
      alert('Tidak ada data untuk diekspor');
      return;
    }

    const sortedItemsForExport = [...items].sort((a, b) =>
      compareAddressNatural(a.address, b.address),
    );

    const rows = sortedItemsForExport.map((item, idx) => {
      const skuKey = (item.sku || '').trim().toLowerCase();
      const beratPerCarton = skuKey ? beratPerCartonBySku.get(skuKey) : undefined;
      const isCarton = ['karton', 'carton', 'ctn', 'krt'].includes(
        (item.unit || '').trim().toLowerCase(),
      );
      const estWeight =
        beratPerCarton !== undefined && isCarton ? item.qty_order * beratPerCarton : null;
      return {
        No: idx + 1,
        Alamat: item.address || '—',
        SKU: item.sku || '—',
        'Nama Produk': item.product_name ? item.product_name.toUpperCase() : '—',
        'Qty Perintah': item.qty_order,
        'Qty Realisasi': item.qty_actual ?? '',
        Unit: item.unit || '—',
        ED: formatExpDate(item.exp_date),
        'Estimasi Berat (kg)': estWeight !== null ? Number(estWeight.toFixed(2)) : '',
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const keys = Object.keys(rows[0] || {});
    ws['!cols'] = keys.map((k) => ({
      wch: Math.max(k.length, ...rows.map((r) => String((r as any)[k] ?? '').length)) + 2,
    }));

    const infoRows = [
      { Key: 'No. DO', Value: activeOrder.do_number },
      {
        Key: 'Pemilik Barang',
        Value: activeOrder.owner_code || ownerCodeOf(activeOrder.owner_id) || '—',
      },
      { Key: 'Penerima', Value: activeOrder.recipient || '—' },
      { Key: 'Status', Value: DO_STATUS[activeOrder.status]?.label || activeOrder.status },
      { Key: 'Tanggal Pengambilan', Value: formatDateSafely(activeOrder.pickup_date) },
      { Key: 'Tanggal Dibuat', Value: formatDateSafely(activeOrder.created_at) },
      { Key: 'Dicetak', Value: format(new Date(), 'd MMM yyyy HH:mm', { locale: id }) },
    ];
    const wsInfo = XLSX.utils.json_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 20 }, { wch: 40 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Job Order');
    XLSX.utils.book_append_sheet(wb, wsInfo, 'Info');
    XLSX.writeFile(
      wb,
      `job-order-${activeOrder.do_number}-${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`,
    );
  }

  const totalOrderPages = Math.ceil(orderTotal / DO_PAGE_SIZE);

  const summaryItems = {
    ok: items.filter((i) => i.status === 'ok').length,
    short: items.filter((i) => i.status === 'short').length,
    missing: items.filter((i) => i.status === 'missing').length,
    excess: items.filter((i) => i.status === 'excess').length,
    pending: items.filter((i) => i.status === 'pending').length,
  };

  const totalQtyOrdered = items.reduce((sum, i) => sum + i.qty_order, 0);
  const totalQtyActual = items.reduce((sum, i) => sum + (i.qty_actual ?? 0), 0);

  if (!activeChamber) return <LoadingState />;

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Surat Perintah Pengambilan{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              / Job Order
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>

        <div className="flex gap-2 flex-wrap">
          {activeOrder && (
            <>
              <button
                onClick={printDO}
                className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                style={{
                  border: '1px solid var(--accent2)',
                  color: 'var(--accent2)',
                }}
              >
                <Printer size={15} />
                <span>Print</span>
              </button>

              <button
                onClick={exportDOExcel}
                className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                style={{
                  border: '1px solid var(--accent2)',
                  color: 'var(--accent2)',
                }}
              >
                <FileSpreadsheet size={15} />
                <span>Export Excel</span>
              </button>

              {/* ── TOMBOL EDIT — muncul untuk DO executed ── */}
              {!isOperator && activeOrder.status === 'executed' && (
                <button
                  onClick={() => setShowEditModal(true)}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                  style={{
                    border: '1px solid var(--accent2)',
                    color: 'var(--accent2)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <SquarePen size={15} />
                  <span>Edit DO</span>
                </button>
              )}

              {!isOperator && activeOrder.status === 'draft' && (
                <button
                  onClick={issueOrder}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .08)',
                    border: '1px solid var(--accent)',
                    color: 'var(--accent)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <Send size={15} />
                  <span>Terbitkan</span>
                </button>
              )}

              {!isOperator && activeOrder.status === 'issued' && (
                <button
                  onClick={validateOrder}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                  style={{
                    background: 'rgba(255,194,53,.08)',
                    border: '1px solid var(--warn)',
                    color: 'var(--warn)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <CheckCircle2 size={15} />
                  <span>Selesai Validasi</span>
                </button>
              )}

              {!isOperator && activeOrder.status === 'validated' && (
                <button
                  onClick={executeOrder}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                  style={{
                    background: 'rgba(0,255,157,.08)',
                    border: '1px solid var(--accent2)',
                    color: 'var(--accent2)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <Zap size={15} />
                  <span>Eksekusi Keluar</span>
                </button>
              )}

              {!isOperator && ['draft', 'issued'].includes(activeOrder.status) && (
                <button
                  onClick={cancelOrder}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                  style={{
                    border: '1px solid var(--dim)',
                    color: 'var(--accent2)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  <X size={15} />
                  <span>Batalkan</span>
                </button>
              )}

              <button
                onClick={() => setActive(null)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
                style={{
                  border: '1px solid var(--dim)',
                  color: 'var(--dim)',
                }}
              >
                <ArrowLeft size={15} />
                <span>Kembali</span>
              </button>
            </>
          )}

          {!isOperator && !activeOrder && (
            <button
              onClick={() => setShowForm(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 rounded-md text-sm font-semibold"
              style={{
                border: '1px solid var(--dim)',
                color: 'var(--dim)',
              }}
            >
              <Plus size={15} />
              <span>Buat DO Baru</span>
            </button>
          )}
        </div>
      </div>

      {/* Modal buat DO */}
      {showForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,.7)' }}
        >
          <div
            className="rounded-xl p-6 w-full max-w-lg"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <h2
              className="font-bold text-base mb-4 tracking-widest uppercase"
              style={{ color: 'var(--accent)' }}
            >
              Buat Surat Perintah Pengambilan
            </h2>
            <div className="space-y-3">
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Pemilik Barang *
                </label>
                <select
                  value={doOwnerId}
                  onChange={(e) => setDoOwnerId(e.target.value)}
                  className="form-input w-full cursor-pointer"
                >
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} — {o.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] mt-1" style={{ color: 'var(--dim)' }}>
                  Satu DO hanya bisa berisi barang milik satu pemilik.
                </p>
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Tujuan/Mobil & Nopol *
                </label>
                <input
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="Mis. Mobil 1 / S 1234 AA / Sopir : Ahmad"
                  className="form-input w-full"
                  style={{ textTransform: 'capitalize' }}
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Tanggal Pengambilan *
                </label>
                <input
                  type="date"
                  value={pickupDate}
                  onChange={(e) => setPickupDate(e.target.value)}
                  className="form-input w-full date-white"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Stockkeeper
                </label>
                <input
                  value={signatureName}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder="Nama Stockeeper"
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Catatan
                </label>
                <textarea
                  value={doNotes}
                  onChange={(e) => setDoNotes(e.target.value)}
                  placeholder="Catatan tambahan..."
                  rows={3}
                  className="form-text-area w-full"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={createDO}
                  disabled={saving}
                  className="flex-1 py-2 rounded-md text-sm font-semibold"
                  style={{
                    border: '1px solid var(--koridor)',
                    color: 'var(--dim)',
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  {saving ? 'Membuat...' : '✓ Buat DO'}
                </button>
                <button
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 rounded-md text-sm"
                  style={{
                    border: '1px solid var(--accent2)',
                    color: 'var(--accent2)',
                  }}
                >
                  Batal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit DO Modal ── */}
      {showEditModal && activeOrder && (
        <EditDOModal
          order={activeOrder}
          items={items}
          activeChamber={activeChamber}
          warehouseCode={warehouseCode}
          chamberLabel={chamberLabel}
          onClose={() => setShowEditModal(false)}
          onSaved={async () => {
            await loadItems(activeOrder.id);
            await loadOrders();
            // Refresh activeOrder
            const updated = orders.find((o) => o.id === activeOrder.id);
            if (updated) setActive(updated);
          }}
        />
      )}

      {activeOrder ? (
        <>
          <div className="flex flex-col lg:flex-row gap-3 items-stretch">
            {/* Info DO */}
            <div
              className="rounded-lg p-4 flex-1 min-w-0"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              <div className="flex flex-wrap gap-4 items-start justify-between">
                <div>
                  <div
                    className="text-[11px] uppercase tracking-widest mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    No. Surat
                  </div>
                  <div className="font-sans font-black text-xl" style={{ color: 'var(--accent)' }}>
                    {activeOrder.do_number}
                  </div>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <span
                      className="px-2 py-0.5 rounded text-[11px] font-bold"
                      style={{
                        background: DO_STATUS[activeOrder.status]?.bg,
                        color: DO_STATUS[activeOrder.status]?.color,
                        border: `1px solid ${DO_STATUS[activeOrder.status]?.color}44`,
                      }}
                    >
                      {DO_STATUS[activeOrder.status]?.label}
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded text-[11px] font-sans font-bold whitespace-nowrap"
                      style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
                    >
                      Pemilik: {activeOrder.owner_code || ownerCodeOf(activeOrder.owner_id) || '—'}
                    </span>
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      Penerima:{' '}
                      <span className="font-semibold" style={{ color: 'var(--text)' }}>
                        {activeOrder.recipient}
                      </span>
                    </span>
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      Tgl Ambil:{' '}
                      <span className="font-semibold" style={{ color: 'var(--text)' }}>
                        {format(new Date(activeOrder.pickup_date), 'd MMM yyyy', { locale: id })}
                      </span>
                    </span>
                  </div>
                  {activeOrder.notes && (
                    <div className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
                      📝 {activeOrder.notes}
                    </div>
                  )}
                  {items.length > 0 && (
                    <div
                      className="mt-3 text-[13px] font-semibold"
                      style={{ color: 'var(--text)' }}
                    >
                      Total Qty Perintah: {totalQtyOrdered} · Total Qty Realisasi: {totalQtyActual}
                    </div>
                  )}
                </div>

                {items.length > 0 && (
                  <div className="flex flex-wrap gap-2 text-[11px]">
                    {[
                      { label: 'Sesuai', val: summaryItems.ok, col: 'var(--accent)' },
                      { label: 'Kurang', val: summaryItems.short, col: 'var(--accent2)' },
                      { label: 'Tidak ada', val: summaryItems.missing, col: 'var(--accent2)' },
                      { label: 'Lebih', val: summaryItems.excess, col: 'var(--accent2)' },
                      { label: 'Belum validasi', val: summaryItems.pending, col: 'var(--accent2)' },
                      { label: 'Total Qty Perintah', val: totalQtyOrdered, col: 'var(--accent3)' },
                      { label: 'Total Qty Realisasi', val: totalQtyActual, col: 'var(--accent3)' },
                    ]
                      .filter((c) => c.val > 0)
                      .map((c) => (
                        <span
                          key={c.label}
                          className="px-2 py-1 rounded font-bold font-sans"
                          style={{
                            border: `1px solid ${c.col}66`,
                            background: c.col + '18',
                            color: c.col,
                          }}
                        >
                          {c.val} {c.label}
                        </span>
                      ))}
                  </div>
                )}
              </div>
            </div>

            {/* Alur status — sidebar vertikal */}
            <div
              className="rounded-lg p-3 lg:w-52 flex-shrink-0"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              <div
                className="text-[11px] uppercase tracking-widest font-bold mb-2"
                style={{ color: 'var(--dim)' }}
              >
                Alur Status
              </div>
              <div className="flex flex-col gap-1.5">
                {[
                  { s: 'draft', label: 'Draft' },
                  { s: 'issued', label: 'Diterbitkan' },
                  { s: 'validated', label: 'Divalidasi' },
                  { s: 'executed', label: 'Selesai' },
                ].map((step, i) => {
                  const order = ['draft', 'issued', 'validated', 'executed'];
                  const isActive = activeOrder.status === step.s;
                  const isDone = order.indexOf(activeOrder.status) > order.indexOf(step.s);
                  return (
                    <div key={step.s} className="flex items-center gap-2">
                      <span
                        className="w-4 h-4 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                        style={{
                          background: isActive
                            ? 'var(--cform)'
                            : isDone
                              ? 'var(--cform)'
                              : 'var(--cform)',
                          color: isActive || isDone ? 'var(--accent3)' : 'var(--dim)',
                        }}
                      >
                        {isDone ? '✓' : i + 1}
                      </span>
                      <span
                        className="text-[11px] font-bold"
                        style={{
                          color: isActive
                            ? 'var(--accent)'
                            : isDone
                              ? 'var(--accent2)'
                              : 'var(--dim)',
                        }}
                      >
                        {step.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Edit hint untuk executed — dipindah dari blok lama */}
              {!isOperator && activeOrder.status === 'executed' && (
                <button
                  onClick={() => setShowEditModal(true)}
                  className="w-full mt-3 px-3 py-1.5 rounded text-[11px] font-bold transition-all"
                  style={{
                    // background: 'rgba(255,194,53,.1)',
                    border: '1px solid var(--accent)',
                    color: 'var(--dim)',
                  }}
                >
                  Edit
                </button>
              )}
            </div>
          </div>

          {/* ── Seksi tambah item (hanya draft) ── */}
          {!isOperator && activeOrder.status === 'draft' && (
            <div
              className="rounded-lg overflow-hidden"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              {/* Tab bar */}
              <div
                className="flex items-center gap-1 px-3 pt-2"
                style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
              >
                {(
                  [
                    { key: 'manual', icon: Search, label: 'Tambah Item' },
                    { key: 'chamber', icon: Factory, label: 'Chamber Lainya' },
                    { key: 'import', icon: FileSpreadsheet, label: 'Import' },
                  ] as const
                ).map((t) => {
                  const isActive = addItemTab === t.key;
                  const Icon = t.icon;
                  const count =
                    t.key === 'manual'
                      ? selectedItems.length
                      : t.key === 'chamber'
                        ? otherChamberSelected.length
                        : 0;

                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setAddItemTab(t.key)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-sm font-medium ${
                        isActive
                          ? 'border-b-2 border-primary text-primary'
                          : 'text-muted-foreground'
                      }`}
                    >
                      <Icon size={14} />
                      <span>{t.label}</span>
                      {count > 0 && (
                        <span className="ml-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-xs">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="p-4">
                {addItemTab === 'manual' && (
                  <div className="space-y-3">
                    <input
                      value={itemSearch}
                      onChange={(e) => searchInventory(e.target.value)}
                      placeholder="Cari serial / sku / produk / alamat..."
                      className="form-input w-full"
                      autoFocus
                    />

                    {searchResults.length > 0 && (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {[...searchResults]
                          .sort(
                            (a: any, b: any) =>
                              (a.recommendation_qty_distance ?? Number.POSITIVE_INFINITY) -
                              (b.recommendation_qty_distance ?? Number.POSITIVE_INFINITY),
                          )
                          .map((inv, index) => {
                            const remaining = getRemainingDays(inv.exp_date);
                            const expColor =
                              remaining === null
                                ? 'var(--dim)'
                                : remaining < 0
                                  ? 'var(--accent2)'
                                  : remaining <= 30
                                    ? 'var(--accent)'
                                    : remaining <= 90
                                      ? 'var(--warn)'
                                      : 'var(--accent3)';
                            const expLabel =
                              remaining === null
                                ? '—'
                                : remaining < 0
                                  ? `Exp ${Math.abs(remaining)}h lalu`
                                  : remaining === 0
                                    ? 'Hari ini'
                                    : `${remaining} hari`;

                            return (
                              <div
                                key={inv.id}
                                onClick={() => toggleSelectItem(inv)}
                                className="flex items-center gap-3 p-2.5 rounded-lg cursor-pointer"
                                style={{
                                  background: 'var(--panel2)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className="font-sans text-xs"
                                      style={{ color: 'var(--accent)' }}
                                    >
                                      {inv.serial_no}
                                    </span>
                                    {inv.sku && (
                                      <span
                                        className="font-sans text-[11px] px-1.5 py-0.5 rounded"
                                        style={{
                                          background: 'rgba(255,194,53,.1)',
                                          border: '1px solid rgba(255,194,53,.25)',
                                          color: 'var(--accent2)',
                                        }}
                                      >
                                        {inv.sku}
                                      </span>
                                    )}
                                    <span className="font-semibold text-sm truncate">
                                      {inv.product_name}
                                    </span>
                                    {index === 0 && (
                                      <span
                                        className="text-[11px] px-1.5 py-0.5 rounded font-bold"
                                        style={{
                                          color: 'var(--accent2)',
                                          border: '1px solid var(--accent2)',
                                        }}
                                      >
                                        Recommended
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-3 mt-0.5 text-[11px]">
                                    <span style={{ color: 'var(--dim)' }}>
                                      Exp:{' '}
                                      <span style={{ color: expColor }}>
                                        {formatExpDate(inv.exp_date)}
                                      </span>
                                    </span>
                                    <span
                                      className="px-1.5 py-0.5 rounded font-sans font-semibold border"
                                      style={{
                                        fontSize: 9,
                                        color: expColor,
                                        borderColor: expColor + '55',
                                        background: expColor + '15',
                                      }}
                                    >
                                      {expLabel}
                                    </span>
                                    {inv.recommendation_avg_daily_sales > 0 && (
                                      <span style={{ color: 'var(--dim)' }}>
                                        ADS {inv.recommendation_avg_daily_sales}/hari ·{' '}
                                        {inv.recommendation_stock_percentage}% total produk
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <span
                                  className="font-sans text-xs px-2 py-0.5 rounded whitespace-nowrap"
                                  style={{
                                    background: 'rgb(var(--accent-rgb) / .1)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  {inv.address}
                                </span>
                                <span className="text-xs" style={{ color: 'var(--dim)' }}>
                                  {inv.qty - (inv.reserved_qty || 0)} {inv.unit}
                                  {inv.reserved_qty > 0 && (
                                    <span
                                      className="ml-1 text-[11px] font-semibold"
                                      style={{ color: 'var(--accent)' }}
                                    >
                                      ({inv.reserved_qty} direservasi)
                                    </span>
                                  )}
                                </span>
                              </div>
                            );
                          })}
                      </div>
                    )}

                    {selectedItems.length > 0 && (
                      <div>
                        <div
                          className="text-[11px] uppercase tracking-widest font-bold mb-2"
                          style={{ color: 'var(--dim)' }}
                        >
                          Item Dipilih ({selectedItems.length})
                        </div>
                        <div className="space-y-1.5">
                          {selectedItems.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center gap-3 p-2 rounded"
                              style={{
                                background: 'rgba(0,255,157,.04)',
                                border: '1px solid rgba(0,255,157,.15)',
                              }}
                            >
                              <span className="text-xs font-semibold flex-1">
                                {item.product_name}
                              </span>
                              <span
                                className="text-[11px] font-sans"
                                style={{ color: 'var(--accent)' }}
                              >
                                {item.address}
                              </span>
                              <div className="flex items-center gap-1">
                                <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                                  Qty:
                                </span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  max={item.qty - (item.reserved_qty || 0)}
                                  value={item.qty_order}
                                  onChange={(e) =>
                                    updateSelectedQty(item.id, parseInt(e.target.value) || 1)
                                  }
                                  className="form-input text-center py-0.5"
                                  style={{ width: '60px' }}
                                />
                                <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                                  / {item.qty - (item.reserved_qty || 0)} tersedia
                                </span>
                              </div>
                              <button
                                onClick={() => toggleSelectItem(item)}
                                className="text-[11px] px-1.5 py-0.5 rounded"
                                style={{
                                  color: 'var(--accent3)',
                                  border: '1px solid rgba(255,92,53,.3)',
                                }}
                              >
                                ✕
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          onClick={addItemsToDO}
                          disabled={saving}
                          className="mt-3 px-4 py-2 rounded-md text-sm font-semibold"
                          style={{
                            background: 'rgba(0,255,157,.08)',
                            border: '1px solid var(--accent3)',
                            color: 'var(--accent3)',
                            opacity: saving ? 0.6 : 1,
                          }}
                        >
                          + Tambahkan ke DO
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {addItemTab === 'import' && (
                  <div className="space-y-3">
                    <div
                      className="text-[11px] rounded px-3 py-2 leading-relaxed"
                      style={{
                        background: 'var(--cform)',
                        color: 'var(--dim)',
                      }}
                    >
                      Kolom: <b style={{ color: 'var(--accent)' }}>SKU</b> ·{' '}
                      <b style={{ color: 'var(--accent)' }}>Nama Produk</b> ·{' '}
                      <b style={{ color: 'var(--accent)' }}>Qty</b> · Satuan (opsional).
                    </div>

                    {!importPreview.length && (
                      <div
                        className="rounded-lg flex flex-col items-center justify-center gap-1.5 py-6 cursor-pointer transition-all"
                        style={{
                          border: `1.5px dashed ${importDragging ? 'var(--accent)' : 'var(--accent6)'}`,
                          background: importDragging ? 'var(--bg)' : 'transparent',
                        }}
                        onClick={() => importFileRef.current?.click()}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setImportDragging(true);
                        }}
                        onDragLeave={() => setImportDragging(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setImportDragging(false);
                          const f = e.dataTransfer.files[0];
                          if (f) handleImportFile(f);
                        }}
                      >
                        {importLoading ? (
                          <>
                            <div className="text-xl">⚙️</div>
                            <span className="text-xs" style={{ color: 'var(--dim)' }}>
                              Memproses & mencari stok...
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="text-xl">+</span>
                            <span className="text-xs font-semibold" style={{ color: 'var(--dim)' }}>
                              Klik atau drag & drop file Excel (.xlsx · .xls · .csv)
                            </span>
                          </>
                        )}
                      </div>
                    )}
                    <input
                      ref={importFileRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImportFile(f);
                      }}
                    />

                    {importError && (
                      <div
                        className="text-xs px-3 py-2 rounded"
                        style={{
                          background: 'rgba(255,92,53,.08)',
                          border: '1px solid rgba(255,92,53,.25)',
                          color: 'var(--accent3)',
                        }}
                      >
                        ⚠️ {importError}
                      </div>
                    )}

                    {importPreview.length > 0 && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap gap-2 text-[11px]">
                          {[
                            {
                              label: 'Terpenuhi',
                              count: importPreview.filter((r) => r.status === 'ok').length,
                              col: 'var(--accent2)',
                            },
                            {
                              label: 'Sebagian',
                              count: importPreview.filter((r) => r.status === 'partial').length,
                              col: 'var(--warn)',
                            },
                            {
                              label: 'Stok kurang',
                              count: importPreview.filter((r) => r.status === 'insufficient')
                                .length,
                              col: 'var(--accent3)',
                            },
                            {
                              label: 'Tidak ditemukan',
                              count: importPreview.filter((r) => r.status === 'not_found').length,
                              col: 'var(--accent3)',
                            },
                          ]
                            .filter((b) => b.count > 0)
                            .map((b) => (
                              <span
                                key={b.label}
                                className="px-2 py-1 rounded font-bold font-sans"
                                style={{
                                  border: `1px solid ${b.col}55`,
                                  background: b.col + '15',
                                  color: b.col,
                                }}
                              >
                                {b.count} {b.label}
                              </span>
                            ))}
                        </div>

                        <div className="flex gap-2">
                          <button
                            onClick={commitImport}
                            disabled={saving}
                            className="px-4 py-2 rounded-md text-sm font-semibold"
                            style={{
                              background: 'rgba(0,255,157,.08)',
                              border: '1px solid var(--accent2)',
                              color: 'var(--accent2)',
                              opacity: saving ? 0.6 : 1,
                            }}
                          >
                            {saving
                              ? 'Menyimpan...'
                              : `✓ Tambahkan ke DO (${importPreview.reduce((s, r) => s + r.slots.length, 0)} slot)`}
                          </button>
                          <button
                            onClick={resetImport}
                            className="px-3 py-2 rounded-md text-sm"
                            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                          >
                            🔄 Upload Ulang
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {addItemTab === 'chamber' && (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      🏭 Cari & tambahkan stok dari chamber lain di lokasi yang sama
                      {otherChamberSelected.length > 0 && (
                        <span style={{ color: 'var(--warn)' }}>
                          {' '}
                          · {otherChamberSelected.length} item dipilih
                        </span>
                      )}
                    </span>
                    <button
                      onClick={openChamberModal}
                      className="text-xs px-3 py-1.5 rounded-md font-semibold"
                      style={{ border: '1px solid var(--warn)', color: 'var(--warn)' }}
                    >
                      Pilih Chamber →
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Modal pilih chamber */}
          {showChamberModal && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center"
              style={{ background: 'rgba(0,0,0,.75)' }}
            >
              <div
                className="rounded-xl w-full max-w-2xl flex flex-col"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--border)',
                  maxHeight: '85vh',
                }}
              >
                <div
                  className="flex items-center justify-between px-5 py-4"
                  style={{ borderBottom: '1px solid var(--border)' }}
                >
                  <div>
                    <div
                      className="font-bold text-sm tracking-widest uppercase"
                      style={{ color: 'var(--warn)' }}
                    >
                      🏭 Tambah dari Chamber Lain
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                      Lokasi: {activeChamber?.location_id} · Chamber aktif: {chamberLabel}
                    </div>
                  </div>
                  <button
                    onClick={() => setShowChamberModal(false)}
                    className="px-3 py-1.5 rounded text-sm"
                    style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                  >
                    ✕ Tutup
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  <div>
                    <div
                      className="text-[11px] uppercase tracking-widest font-bold mb-2"
                      style={{ color: 'var(--dim)' }}
                    >
                      Step 1 — Pilih Chamber
                    </div>
                    {otherChambers.length === 0 ? (
                      <div className="text-sm py-3 text-center" style={{ color: 'var(--dim)' }}>
                        Tidak ada chamber lain di lokasi ini.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {otherChambers.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => selectOtherChamber(c)}
                            className="px-3 py-2 rounded-lg text-sm font-semibold transition-all"
                            style={{
                              border: `1px solid ${selectedOtherChamber?.id === c.id ? 'var(--warn)' : 'var(--border)'}`,
                              background:
                                selectedOtherChamber?.id === c.id
                                  ? 'rgba(255,194,53,.12)'
                                  : 'transparent',
                              color:
                                selectedOtherChamber?.id === c.id ? 'var(--warn)' : 'var(--dim)',
                            }}
                          >
                            🏭 {c.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {selectedOtherChamber && (
                    <div>
                      <div
                        className="text-[11px] uppercase tracking-widest font-bold mb-2"
                        style={{ color: 'var(--dim)' }}
                      >
                        Step 2 — Cari Produk di{' '}
                        <span style={{ color: 'var(--warn)' }}>{selectedOtherChamber.name}</span>
                      </div>
                      <input
                        value={otherChamberSearch}
                        onChange={(e) => searchOtherChamberInventory(e.target.value)}
                        placeholder="Cari serial / produk / alamat..."
                        className="form-input w-full"
                        autoFocus
                      />

                      {otherChamberLoading && (
                        <div className="text-xs py-3 text-center" style={{ color: 'var(--dim)' }}>
                          Mencari...
                        </div>
                      )}

                      {otherChamberResults.length > 0 && (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto mt-2">
                          {otherChamberResults.map((inv) => {
                            const avail = inv.qty - (inv.reserved_qty || 0);
                            const isSelected = otherChamberSelected.some(
                              (i) => i.inventory_id === inv.id,
                            );
                            const remaining = getRemainingDays(inv.exp_date);
                            const expColor =
                              remaining === null
                                ? 'var(--dim)'
                                : remaining < 0
                                  ? 'var(--accent3)'
                                  : remaining <= 30
                                    ? '#f97316'
                                    : remaining <= 90
                                      ? 'var(--warn)'
                                      : 'var(--accent2)';

                            return (
                              <div
                                key={inv.id}
                                onClick={() => toggleOtherChamberItem(inv)}
                                className="flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all"
                                style={{
                                  background: isSelected ? 'rgba(255,194,53,.07)' : 'var(--panel2)',
                                  border: `1px solid ${isSelected ? 'rgba(255,194,53,.4)' : 'var(--border)'}`,
                                }}
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className="font-sans text-xs"
                                      style={{ color: 'var(--accent)' }}
                                    >
                                      {inv.serial_no}
                                    </span>
                                    {inv.sku && (
                                      <span
                                        className="font-sans text-[11px] px-1.5 py-0.5 rounded"
                                        style={{
                                          background: 'rgba(255,194,53,.1)',
                                          border: '1px solid rgba(255,194,53,.25)',
                                          color: 'var(--warn)',
                                        }}
                                      >
                                        {inv.sku}
                                      </span>
                                    )}
                                    <span className="font-semibold text-sm truncate">
                                      {inv.product_name}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-3 mt-0.5 text-[11px]">
                                    <span style={{ color: 'var(--dim)' }}>
                                      Exp:{' '}
                                      <span style={{ color: expColor }}>
                                        {formatExpDate(inv.exp_date)}
                                      </span>
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className="font-sans text-xs px-2 py-0.5 rounded"
                                  style={{
                                    background: 'rgb(var(--accent-rgb) / .1)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  {inv.address}
                                </span>
                                <span className="text-xs" style={{ color: 'var(--dim)' }}>
                                  {avail} {inv.unit}
                                </span>
                                {isSelected && <span style={{ color: 'var(--warn)' }}>✓</span>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {otherChamberSelected.length > 0 && (
                    <div>
                      <div
                        className="text-[11px] uppercase tracking-widest font-bold mb-2"
                        style={{ color: 'var(--dim)' }}
                      >
                        Item Dipilih dari Chamber Lain ({otherChamberSelected.length})
                      </div>
                      <div className="space-y-1.5">
                        {otherChamberSelected.map((item) => (
                          <div
                            key={item.inventory_id}
                            className="flex items-center gap-3 p-2 rounded"
                            style={{
                              background: 'rgba(255,194,53,.05)',
                              border: '1px solid rgba(255,194,53,.2)',
                            }}
                          >
                            <span
                              className="text-[11px] px-1.5 py-0.5 rounded font-bold"
                              style={{ background: 'rgba(255,194,53,.1)', color: 'var(--warn)' }}
                            >
                              {item.chamber_name}
                            </span>
                            <span className="text-xs font-semibold flex-1">
                              {item.product_name}
                            </span>
                            <span
                              className="text-[11px] font-sans"
                              style={{ color: 'var(--accent)' }}
                            >
                              {item.address}
                            </span>
                            <div className="flex items-center gap-1">
                              <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                                Qty:
                              </span>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={item.qty_order}
                                onChange={(e) =>
                                  updateOtherChamberQty(
                                    item.inventory_id,
                                    parseInt(e.target.value) || 1,
                                  )
                                }
                                className="form-input text-center py-0.5"
                                style={{ width: '60px' }}
                              />
                              <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                                / {item.qty - item.reserved_qty} tersedia
                              </span>
                            </div>
                            <button
                              onClick={() => toggleOtherChamberItem({ id: item.inventory_id })}
                              className="text-[11px] px-1.5 py-0.5 rounded"
                              style={{
                                color: 'var(--accent3)',
                                border: '1px solid rgba(255,92,53,.3)',
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div
                  className="flex gap-2 px-5 py-4"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <button
                    onClick={addOtherChamberItemsToDO}
                    disabled={saving || otherChamberSelected.length === 0}
                    className="flex-1 py-2 rounded-md text-sm font-semibold"
                    style={{
                      background: 'rgba(255,194,53,.08)',
                      border: '1px solid var(--warn)',
                      color: 'var(--warn)',
                      opacity: saving || otherChamberSelected.length === 0 ? 0.5 : 1,
                    }}
                  >
                    {saving
                      ? 'Menyimpan...'
                      : `✓ Tambahkan ${otherChamberSelected.length} item ke DO`}
                  </button>
                  <button
                    onClick={() => setShowChamberModal(false)}
                    className="px-4 py-2 rounded-md text-sm"
                    style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                  >
                    Batal
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Tabel item */}
          <div
            className="rounded-lg overflow-hidden"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2.5 flex items-center justify-between"
              style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
            >
              <span
                className="text-xs font-bold tracking-widest uppercase"
                style={{ color: 'var(--text2)' }}
              >
                Daftar Barang ({items.length} item)
              </span>
              {items.length > 0 && (
                <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
                  Total order: {items.reduce((s, i) => s + i.qty_order, 0)} · Realisasi:{' '}
                  {items.reduce((s, i) => s + (i.qty_actual || 0), 0)}
                  {(() => {
                    const { totalKg, incompleteCount } = estimateRowsWeightKg(
                      items.map((i) => ({ qty: i.qty_order, unit: i.unit, sku: i.sku })),
                      beratPerCartonBySku,
                    );
                    if (totalKg <= 0) return null;
                    return (
                      <>
                        {' '}
                        · Estimasi berat:{' '}
                        {totalKg.toLocaleString('id-ID', { maximumFractionDigits: 1 })} kg
                        {incompleteCount > 0
                          ? ` (${incompleteCount} item belum ada data berat)`
                          : ''}
                      </>
                    );
                  })()}
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr
                    style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}
                  >
                    {[
                      'Serial No',
                      'SKU',
                      'Chamber',
                      'Alamat',
                      'Produk',
                      'Qty Perintah',
                      'Qty Realisasi',
                      'Satuan',
                      'Exp Date',
                      'Status',
                      'Aksi',
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--text2)' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="px-3 py-8 text-center"
                        style={{ color: 'var(--dim)' }}
                      >
                        {activeOrder.status === 'draft'
                          ? 'Belum ada item. "Import dari Excel" atau "+ Cari Barang" untuk menambah.'
                          : 'Tidak ada item.'}
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <tr key={item.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                        <td
                          className="px-2 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {item.serial_no || '—'}
                        </td>
                        <td
                          className="px-2 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {item.sku || '—'}
                        </td>
                        <td className="px-3 py-2">
                          {(item as any).source_chamber_id &&
                          (item as any).source_chamber_id !== activeOrder.chamber_id ? (
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                              style={{
                                background: 'rgba(255,194,53,.1)',
                                border: '1px solid rgba(255,194,53,.3)',
                                color: 'var(--warn)',
                              }}
                            >
                              🏭 {(item as any).source_chamber_name || 'Lain'}
                            </span>
                          ) : (
                            <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                              —
                            </span>
                          )}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {item.address || '—'}
                        </td>
                        <td>
                          <span className="px-3 py-2 font-sans max-w-[140px] truncate cursor-help">
                            {item.product_name || '—'}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-semibold">{item.qty_order}</td>
                        <td className="px-2 py-2">
                          {!isOperator && activeOrder.status === 'issued' ? (
                            <input
                              type="text"
                              inputMode="numeric"
                              value={qtyActualDraft[item.id] ?? ''}
                              onChange={(e) => draftQtyActual(item.id, e.target.value)}
                              onBlur={() => commitQtyActual(item.id, item.qty_order)}
                              className="form-input text-center py-0.5"
                              style={{ width: '64px' }}
                            />
                          ) : (
                            <span
                              className="font-sans font-semibold"
                              style={{
                                color:
                                  item.qty_actual === item.qty_order
                                    ? 'var(--accent2)'
                                    : item.qty_actual
                                      ? 'var(--warn)'
                                      : 'var(--dim)',
                              }}
                            >
                              {item.qty_actual ?? ' '}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2">{item.unit || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-[11px]">
                          {formatExpDate(item.exp_date)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                            style={{
                              color: ITEM_STATUS[item.status]?.color,
                              border: `1px solid ${ITEM_STATUS[item.status]?.color}44`,
                              background: `${ITEM_STATUS[item.status]?.color}11`,
                            }}
                          >
                            {ITEM_STATUS[item.status]?.label}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {!isOperator && activeOrder.status === 'draft' && (
                            <button
                              onClick={() => removeItem(item.id)}
                              className="px-2 py-1 rounded text-[11px]"
                              style={{
                                color: 'var(--accent3)',
                                border: '1px solid rgba(255,92,53,.3)',
                              }}
                            >
                              🗑️
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Daftar DO */
        <div
          className="rounded-lg overflow-hidden"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
            style={{
              background: 'var(--header)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span
              className="text-xs font-bold tracking-widest uppercase"
              style={{ color: 'var(--text2)' }}
            >
              Riwayat Surat Perintah
            </span>
            <div className="flex gap-2">
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="form-input text-xs py-1"
                style={{ width: '130px' }}
              >
                <option value="">Semua Status</option>
                {Object.entries(DO_STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
              <input
                value={searchDO}
                onChange={(e) => setSearchDO(e.target.value)}
                placeholder="Cari ..."
                className="form-input text-xs py-1"
                style={{ width: '220px' }}
              />
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
              <LoadingState small />
            </div>
          ) : orders.length === 0 ? (
            <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
              Belum ada surat perintah.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr
                    style={{
                      background: 'var(--header)',
                      borderBottom: '2px solid var(--border)',
                    }}
                  >
                    {[
                      'Tgl Dibuat',
                      'No. DO',
                      'Pemilik',
                      'Status',
                      'Penerima',
                      'Catatan',
                      'Aksi',
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--text2)' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {format(new Date(o.created_at), 'dd MMM yy HH:mm', {
                          locale: id,
                        })}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] font-semibold whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {o.do_number}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] font-bold whitespace-nowrap"
                        style={{ color: 'var(--accent)' }}
                        title={o.owner_name || ''}
                      >
                        {o.owner_code || ownerCodeOf(o.owner_id) || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-sans whitespace-nowrap"
                          style={{
                            background: DO_STATUS[o.status]?.bg,
                            color: DO_STATUS[o.status]?.color,
                            border: `1px solid ${DO_STATUS[o.status]?.color}44`,
                          }}
                        >
                          {DO_STATUS[o.status]?.label}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2 text-[11px] font-sans font-semibold"
                        title={o.recipient}
                      >
                        {o.recipient}
                      </td>
                      <td
                        className="px-3 py-2 text-[11px] font-sans font-semibold overflow-hidden text-ellipsis"
                        style={{ color: 'var(--dim)' }}
                        title={o.notes || ''}
                      >
                        {o.notes || '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex gap-1.5">
                          <button
                            onClick={() => setActive(o)}
                            className="px-2 py-1 rounded-md text-[11px] transition-all"
                            style={{
                              border: '1px solid var(--dim))',
                              color: 'var(--dim)',
                            }}
                          >
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                              {isOperator ? (
                                <>
                                  <Eye size={13} />
                                  <span>View</span>
                                </>
                              ) : o.status === 'draft' ? (
                                <>
                                  <SquarePen size={13} />
                                  <span>Edit</span>
                                </>
                              ) : o.status === 'issued' ? (
                                <>
                                  <CheckCircle2 size={13} />
                                  <span>Validasi</span>
                                </>
                              ) : (
                                <>
                                  <Eye size={13} />
                                  <span>View</span>
                                </>
                              )}
                            </span>
                          </button>
                          {/* Tombol edit cepat untuk executed */}
                          {!isOperator && o.status === 'executed' && (
                            <button
                              onClick={async () => {
                                setActive(o);
                                await loadItems(o.id);
                                // Delay sedikit agar items ter-load dulu
                                setTimeout(() => setShowEditModal(true), 300);
                              }}
                              title="Edit DO"
                              className="inline-flex items-center justify-center px-2 py-1 rounded text-[11px] transition-all"
                              style={{
                                border: '1px solid var(--dim)',
                                color: 'var(--dim)',
                              }}
                            >
                              <SquarePen size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loading && totalOrderPages > 1 && (
            <div
              className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                Halaman {orderPage} dari {totalOrderPages} · {orderTotal.toLocaleString('id')} total
                surat
              </span>
              <div className="flex gap-1">
                <button
                  onClick={() => setOrderPage((page) => Math.max(1, page - 1))}
                  disabled={orderPage === 1}
                  className="px-3 py-1 rounded text-xs font-semibold transition-all disabled:opacity-30"
                  style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                >
                  ‹ Sebelumnya
                </button>
                {Array.from({ length: Math.min(5, totalOrderPages) }, (_, index) => {
                  const start = Math.max(1, Math.min(orderPage - 2, totalOrderPages - 4));
                  const page = start + index;
                  if (page > totalOrderPages) return null;
                  return (
                    <button
                      key={page}
                      onClick={() => setOrderPage(page)}
                      className="px-2.5 py-1 rounded text-xs font-mono font-bold transition-all"
                      style={{
                        background:
                          page === orderPage ? 'rgb(var(--accent-rgb) / .15)' : 'transparent',
                        border: `1px solid ${page === orderPage ? 'var(--accent)' : 'var(--border)'}`,
                        color: page === orderPage ? 'var(--accent)' : 'var(--dim)',
                      }}
                    >
                      {page}
                    </button>
                  );
                })}
                <button
                  onClick={() => setOrderPage((page) => Math.min(totalOrderPages, page + 1))}
                  disabled={orderPage === totalOrderPages}
                  className="px-3 py-1 rounded text-xs font-semibold transition-all disabled:opacity-30"
                  style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                >
                  Berikutnya ›
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
