'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { apiGet } from '@/lib/api';
import type { Product, Inventory } from '@/types';
import { Camera, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  mode: 'inbound' | 'outbound' | 'putaway' | 'adjustment' | 'product';
  onProductFound?: (p: Product) => void;
  onInventoryFound?: (i: Inventory) => void;
  onBarcodeRaw?: (code: string) => void;
}

export function ScannerModal({
  open,
  onClose,
  mode,
  onProductFound,
  onInventoryFound,
  onBarcodeRaw,
}: Props) {
  const manualRef = useRef<HTMLInputElement>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<{
    ok: boolean;
    title: string;
    detail: string;
  } | null>(null);
  const quaggaRef = useRef<any>(null);
  const lastCode = useRef('');
  const lastTime = useRef(0);

  // Load Quagga dynamically (client-only)
  const startCamera = useCallback(async () => {
    const QuaggaModule = await import('quagga');
    const Quagga = QuaggaModule.default || (QuaggaModule as any);
    quaggaRef.current = Quagga;

    setStatus('Memulai kamera...');
    Quagga.init(
      {
        inputStream: {
          name: 'Live',
          type: 'LiveStream',
          target: document.getElementById('quagga-container'),
          constraints: {
            facingMode: 'environment',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          area: { top: '10%', right: '5%', left: '5%', bottom: '10%' },
        },
        locator: { patchSize: 'medium', halfSample: true },
        numOfWorkers: 2,
        decoder: {
          readers: [
            'code_128_reader',
            'ean_reader',
            'ean_8_reader',
            'upc_reader',
            'upc_e_reader',
            'code_39_reader',
            'code_93_reader',
          ],
        },
        locate: true,
      },
      (err: any) => {
        if (err) {
          setCameraOn(false);
          setStatus('Kamera gagal: ' + err.message);
          alert(
            'Kamera tidak bisa diakses.\n' +
              err.message +
              '\n\nGunakan input manual atau scanner USB.',
          );
          return;
        }
        Quagga.start();
        setCameraOn(true);
        setStatus('Kamera aktif — arahkan ke barcode');
      },
    );

    Quagga.onDetected((res: any) => {
      const code = res?.codeResult?.code;
      if (!code) return;
      const now = Date.now();
      if (code === lastCode.current && now - lastTime.current < 2500) return;
      lastCode.current = code;
      lastTime.current = now;
      setStatus('Terdeteksi: ' + code);
      processCode(code);
    });
  }, [mode]);

  function stopCamera() {
    if (quaggaRef.current) {
      try {
        quaggaRef.current.stop();
      } catch {}
      quaggaRef.current = null;
    }
    setCameraOn(false);
  }

  function handleClose() {
    stopCamera();
    setResult(null);
    setStatus('');
    lastCode.current = '';
    onClose();
  }

  async function processCode(code: string) {
    if (!code.trim()) return;

    // Mode: raw field input (for product master barcode field)
    if (mode === 'product') {
      onBarcodeRaw?.(code);
      setResult({
        ok: true,
        title: 'Barcode: ' + code,
        detail: 'Dimasukkan ke field',
      });
      return;
    }

    // Try inventory serial first (for out/putaway/adj)
    if (['outbound', 'putaway', 'adjustment'].includes(mode)) {
      try {
        const invData = await apiGet('/api/inventory', {
          serial_no: code,
          with_category: 'true',
          with_product: 'true',
          with_slot: 'true',
          limit: '1',
        });
        const inv = invData?.[0];
        if (inv) {
          setResult({
            ok: true,
            title: inv.product_name,
            detail: `Serial: ${code} · ${inv.address}`,
          });
          setTimeout(() => {
            onInventoryFound?.(inv);
            handleClose();
          }, 800);
          return;
        }
      } catch {}
    }

    // Try product barcode / SKU (for inbound)
    try {
      const prodData = await apiGet('/api/products', {
        barcode_or_sku: code,
        with_category: 'true',
        limit: '1',
      });
      const prod = prodData?.[0];

      if (prod && (prod as any).is_active === false) {
        setResult({
          ok: false,
          title: prod.name,
          detail: 'Produk nonaktif. Aktifkan dulu di Master Produk untuk dipakai.',
        });
        return;
      }

      if (prod) {
        setResult({
          ok: true,
          title: prod.name,
          detail: `${(prod as any).category?.name || ''} · SKU: ${prod.sku || '—'}`,
        });
        if (mode === 'inbound') {
          setTimeout(() => {
            onProductFound?.(prod);
            handleClose();
          }, 800);
        } else {
          // For out/putaway/adj: search inventory by product
          try {
            const invs = await apiGet('/api/inventory', {
              product_id: prod.id,
              with_category: 'true',
              with_product: 'true',
              with_slot: 'true',
              limit: '1',
            });
            if (invs?.[0]) {
              setTimeout(() => {
                onInventoryFound?.(invs[0]);
                handleClose();
              }, 800);
            }
          } catch {}
        }
        return;
      }
    } catch {}

    // Not found
    setResult({
      ok: false,
      title: 'Barcode tidak ditemukan',
      detail: 'Kode: ' + code,
    });
  }

  function doManual() {
    const v = manualRef.current?.value?.trim();
    if (v) {
      processCode(v);
      if (manualRef.current) manualRef.current.value = '';
    }
  }

  // Auto-focus manual input when opened
  useEffect(() => {
    if (open) setTimeout(() => manualRef.current?.focus(), 300);
    if (!open) stopCamera();
  }, [open]);

  if (!open) return null;

  // ── FIX: sebelumnya modal dirender langsung di posisi komponen (di dalam
  // <main className="relative z-10"> pada layout dashboard). "relative" +
  // "z-index" pada ancestor itu membuat stacking context baru, sehingga
  // elemen fixed di dalamnya (modal ini, walau z-50) ikut terjebak dan
  // dibandingkan HANYA di dalam context tersebut — bukan secara global.
  // Akibatnya bottom-nav mobile (z-30, saudara <main> di level layout)
  // tetap tergambar di atas bagian bawah modal, menutupi tombol
  // "Aktifkan Kamera"/"Batal" saat modal dibuka di layar HP.
  // Fix: render lewat createPortal ke document.body (pola yang sama dipakai
  // ChamberSwitcher & peta gudang) supaya modal keluar dari stacking
  // context manapun dan z-index-nya dibandingkan secara global lagi. ──
  const modal = (
    <div
      className="fixed inset-0 z-[9999] flex items-end md:items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,.78)', backdropFilter: 'blur(3px)' }}
    >
      <div
        className="w-full max-w-md rounded-t-2xl md:rounded-xl overflow-hidden"
        style={{
          background: 'var(--panel2)',
          border: '1px solid var(--border)',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <span
            className="font-bold text-sm uppercase tracking-widest"
            style={{ color: 'var(--accent)' }}
          >
            <span className="inline-flex items-center gap-2">
              <Camera size={16} strokeWidth={1.8} aria-hidden="true" />
              Scan Barcode
            </span>
          </span>
          <button
            onClick={handleClose}
            className="text-xl leading-none"
            style={{
              color: 'var(--dim)',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {/* Camera viewfinder */}
          {cameraOn && (
            <div>
              <div id="quagga-container">
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    pointerEvents: 'none',
                  }}
                >
                  <div
                    className="animate-scan"
                    style={{
                      position: 'absolute',
                      left: '8%',
                      right: '8%',
                      height: '2px',
                      background: 'var(--accent)',
                      boxShadow: '0 0 10px var(--accent)',
                      borderRadius: '2px',
                    }}
                  />
                  {[
                    ['top', 'left'],
                    ['top', 'right'],
                    ['bottom', 'left'],
                    ['bottom', 'right'],
                  ].map(([v, h], i) => (
                    <div
                      key={i}
                      style={{
                        position: 'absolute',
                        width: 22,
                        height: 22,
                        [v]: '8%',
                        [h]: '8%',
                        borderTop: v === 'top' ? '3px solid var(--accent)' : undefined,
                        borderBottom: v === 'bottom' ? '3px solid var(--accent)' : undefined,
                        borderLeft: h === 'left' ? '3px solid var(--accent)' : undefined,
                        borderRight: h === 'right' ? '3px solid var(--accent)' : undefined,
                      }}
                    />
                  ))}
                </div>
              </div>
              <p className="text-center text-xs mt-2" style={{ color: 'var(--dim)' }}>
                {status}
              </p>
            </div>
          )}

          {/* Result */}
          {result && (
            <div
              className="p-3 rounded-lg flex items-center gap-3"
              style={{
                background: result.ok ? 'rgba(0,255,157,.07)' : 'rgba(255,92,53,.07)',
                border: `1px solid ${result.ok ? 'rgba(0,255,157,.3)' : 'rgba(255,92,53,.3)'}`,
              }}
            >
              <span className="text-xl">{result.ok ? '✅' : '⚠️'}</span>
              <div>
                <div className="font-semibold text-sm">{result.title}</div>
                <div className="text-xs" style={{ color: 'var(--dim)' }}>
                  {result.detail}
                </div>
                {!result.ok && (
                  <a
                    href="/products"
                    className="text-xs underline mt-1 block"
                    style={{ color: 'var(--accent)' }}
                  >
                    + Daftarkan produk baru
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Manual input */}
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Input Manual / Scanner USB · Bluetooth
            </label>
            <div className="flex gap-2">
              <input
                ref={manualRef}
                placeholder="Ketik atau scan barcode..."
                className="flex-1 form-input"
                style={{ fontSize: '15px' }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    doManual();
                    e.preventDefault();
                  }
                }}
              />
              <button
                onClick={doManual}
                className="px-4 py-2 rounded-md text-sm font-semibold"
                style={{
                  background: 'rgb(var(--accent-rgb) / .1)',
                  border: '1px solid var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                Cari
              </button>
            </div>
            <p className="text-[11px] mt-1" style={{ color: 'var(--dim)' }}>
              💡 Scanner USB/BT: kursor di kolom ini → scan → otomatis Enter
            </p>
          </div>

          {/* Controls */}
          <div className="flex gap-2 pt-1">
            <button
              onClick={cameraOn ? stopCamera : startCamera}
              className="flex-1 py-2 rounded-md text-sm font-semibold transition-all"
              style={{
                background: cameraOn ? 'rgba(255,92,53,.08)' : 'rgb(var(--accent-rgb) / .1)',
                border: `1px solid ${cameraOn ? 'var(--accent3)' : 'var(--accent)'}`,
                color: cameraOn ? 'var(--accent3)' : 'var(--accent)',
              }}
            >
              {cameraOn ? '⏹ Matikan Kamera' : '📷 Aktifkan Kamera'}
            </button>
            <button
              onClick={handleClose}
              className="flex-1 py-2 rounded-md text-sm font-semibold"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--dim)',
              }}
            >
              Batal
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof window === 'undefined') return null;
  return createPortal(modal, document.body);
}
