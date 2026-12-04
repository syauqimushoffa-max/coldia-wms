import qrcode from 'qrcode-generator';

export interface LabelData {
  serialNo: string;
  gudang: string;
  produk: string;
  qty: number;
  satuan: string;
  exp: string;
  alamat: string;
  status: string;
  batch?: string;
  kategori?: string;
  // Kode pemilik barang (mis. PBS / nama perusahaan titipan) — dicetak menonjol
  // di header supaya palet milik perusahaan berbeda tidak tertukar.
  pemilik?: string;
  isPreOrdered?: boolean;
  created_by?: string;
  printed_by?: string;
}

const STYLES = `
  @page {
    size: A4 landscape;
    margin: 5mm;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    font-family: Arial, Helvetica, sans-serif;
    background: #fff;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .label-container {
    width: 286mm;
    height: 198mm;
    border: 3.5px solid #000;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background: #ffffff;
    overflow: hidden;
  }

  /* ── 1. HEADER SECTION ── */
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 3px solid #000;
    padding: 3.5mm 5mm;
    background: #f8fafc;
    flex-shrink: 0;
  }
  .header-left {
    display: flex;
    flex-direction: column;
    gap: 1.5mm;
  }
  .owner-tag {
    display: inline-flex;
    align-items: center;
    gap: 2mm;
    font-size: 11.5pt;
    font-weight: 800;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: #000;
    background: #e2e8f0;
    border: 1.5px solid #000;
    padding: 1mm 3mm;
    width: fit-content;
  }
  .gudang-title {
    font-size: 18pt;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    color: #000;
    line-height: 1.1;
  }
  .header-right {
    display: flex;
    align-items: center;
    gap: 4mm;
  }
  .badge-po {
    padding: 2mm 4mm;
    border: 2px solid #000;
    background: #fef3c7;
    color: #000;
    font-size: 11pt;
    font-weight: 900;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }
  .doc-meta {
    text-align: right;
    font-size: 11pt;
    font-weight: 700;
    line-height: 1.45;
    color: #111;
    border-left: 2px solid #000;
    padding-left: 4mm;
    font-family: 'Consolas', 'Courier New', monospace;
  }

  /* ── 2. NAMA PRODUK ── */
  .product-section {
    padding: 4mm 5mm;
    border-bottom: 3px solid #000;
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    background: #fff;
  }
  .section-eyebrow {
    font-size: 9.5pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #334155;
    margin-bottom: 1.5mm;
  }
  .product-name {
    font-weight: 900;
    font-family: Arial, Helvetica, sans-serif;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #000;
    line-height: 1.08;
    word-break: break-word;
  }

  /* ── 3. ZONA LOKASI ── */
  .location-row {
    border-bottom: 3px solid #000;
    flex-shrink: 0;
  }
  .address-block {
    padding: 3mm 5mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 38mm;
  }
  .address-value {
    font-weight: 800;
    font-family: Arial, Helvetica, sans-serif;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #000;
    line-height: 1;
    word-break: break-word;
  }

  /* ── 4. ZONA BAWAH: QTY + ED + META GRID + QR ── */
  .bottom-row {
    display: grid;
    grid-template-columns: 52mm 48mm 1fr 50mm;
    height: 52mm;
    flex-shrink: 0;
    background: #fff;
  }

  /* Kotak Qty */
  .qty-card {
    padding: 2.5mm 3mm;
    border-right: 2.5px solid #000;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
  }
  .qty-num {
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 62pt;
    font-weight: 900;
    color: #000;
    line-height: 0.95;
  }
  .qty-unit {
    font-size: 16pt;
    font-weight: 800;
    color: #111;
    margin-top: 1.5mm;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }

  /* Kotak ED */
  .ed-card {
    padding: 2.5mm 2mm;
    border-right: 2.5px solid #000;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    background: #f8fafc;
  }
  .ed-title {
    font-size: 10pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: #334155;
    margin-bottom: 2mm;
  }
  .ed-val {
    font-family: 'Consolas', 'Courier New', monospace;
    font-size: 19pt;
    font-weight: 900;
    letter-spacing: 0.3px;
    color: #000;
    line-height: 1.05;
    white-space: nowrap;
  }

  /* Grid Meta 2 Kolom x 3 Baris */
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    grid-template-rows: repeat(3, 1fr);
    border-right: 2.5px solid #000;
  }
  .meta-card {
    padding: 1.5mm 3mm;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    border-bottom: 1.5px solid #cbd5e1;
    border-right: 1.5px solid #cbd5e1;
  }
  .meta-card:nth-child(2n) {
    border-right: none;
  }
  .meta-card:nth-last-child(-n+2) {
    border-bottom: none;
  }
  .meta-label {
    font-size: 11pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #475569;
    margin-bottom: 0.5mm;
  }
  .meta-val {
    font-size: 14pt;
    font-weight: 500;
    color: #000;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Box QR Code */
  .qr-wrap {
    padding: 2.5mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: #fff;
  }
  .qr-wrap svg, .qr-wrap canvas, .qr-wrap img {
    display: block;
    width: 37mm;
    height: 37mm;
  }
  .sn-text {
    font-size: 9pt;
    font-weight: 900;
    font-family: 'Consolas', 'Courier New', monospace;
    margin-top: 1.5mm;
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 45mm;
    letter-spacing: 0.3px;
  }

  .page-break { page-break-after: always; }

  @media print {
    body { background: transparent; }
    .page-break:last-child { page-break-after: avoid; }
  }
`;

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getAddressFontSize(alamat: string): string {
  const len = (alamat || '').length;
  if (len > 30) return '46pt';
  if (len > 21) return '56pt';
  if (len > 15) return '66pt';
  return '74pt';
}

function getProductFontSize(produk: string): string {
  const len = (produk || '').length;
  if (len > 65) return '36pt';
  if (len > 45) return '44pt';
  if (len > 28) return '52pt';
  return '58pt';
}

function formatExpDate(exp: string): string {
  if (!exp) return '—';
  const date = new Date(exp);
  if (isNaN(date.getTime())) return escapeHtml(exp);

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();

  return `${day}-${month}-${year}`;
}

// QR code dibuat secara lokal sebagai SVG inline (bukan dari CDN), supaya
// tidak diblokir oleh Content-Security-Policy dan tetap tampil saat
// mencetak tanpa koneksi internet.
function buildQrSvg(serialNo: string): string | null {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(serialNo);
    qr.make();
    return qr.createSvgTag(6, 0);
  } catch (e) {
    console.error('QR generation failed:', e);
    return null;
  }
}

function buildLabelHtml(data: LabelData): string {
  const today = new Date().toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const expFormatted = formatExpDate(data.exp);
  const addrFontSize = getAddressFontSize(data.alamat);
  const productFontSize = getProductFontSize(data.produk);
  const qrSvg = buildQrSvg(data.serialNo || '');

  // Semua field yang berasal dari data user/database di-escape sebelum ditulis ke HTML.
  const gudang = escapeHtml(data.gudang || 'GUDANG UTAMA');
  const serialNo = escapeHtml(data.serialNo);
  const produk = escapeHtml(data.produk);
  const alamat = escapeHtml(data.alamat || '—');
  const satuan = escapeHtml(data.satuan);
  const pemilik = escapeHtml(data.pemilik || '');
  const batch = escapeHtml(data.batch || '—');
  const status = escapeHtml(data.status || '—');
  const createdBy = escapeHtml(data.created_by || '—');
  const printedBy = escapeHtml(data.printed_by || '—');

  return `
<div class="label-container">
  <!-- 1. HEADER -->
  <div class="header">
    <div class="header-left">
      <div class="gudang-title">${gudang}</div>
      ${pemilik ? `<div class="owner-tag">Owner: ${pemilik} | SN: ${serialNo}</div>` : ''}
    </div>
    <div class="header-right">
      ${data.isPreOrdered ? `<span class="badge-po">DIPESAN (Outbound)</span>` : ''}
      <div class="doc-meta">
        No. Dokumen: 321.GD.F.005.01<br/>
        Tgl Berlaku: 01.01.2026
      </div>
    </div>
  </div>

  <!-- 2. NAMA PRODUK -->
  <div class="product-section">
    <div class="section-eyebrow">Product</div>
    <div class="product-name" style="font-size: ${productFontSize};">
      ${produk}
    </div>
  </div>

  <!-- 3. LOKASI -->
  <div class="location-row">
    <div class="address-block">
      <div class="section-eyebrow">Location</div>
      <div class="address-value" style="font-size: ${addrFontSize};">
        ${alamat}
      </div>
    </div>
  </div>

  <!-- 4. QTY, ED, META GRID & QR CODE -->
  <div class="bottom-row">
    <div class="qty-card">
      <div class="qty-num">${data.qty}</div>
      <div class="qty-unit">${satuan}</div>
    </div>

    <div class="ed-card">
      <div class="ed-title">ED</div>
      <div class="ed-val">${expFormatted}</div>
    </div>

    <div class="meta-grid">
      <div class="meta-card">
        <div class="meta-label">Batch</div>
        <div class="meta-val">${batch}</div>
      </div>
      <div class="meta-card">
        <div class="meta-label">Status</div>
        <div class="meta-val">${status}</div>
      </div>
      <div class="meta-card">
        <div class="meta-label">Created</div>
        <div class="meta-val">${createdBy}</div>
      </div>
      <div class="meta-card">
        <div class="meta-label">Printed</div>
        <div class="meta-val">${printedBy}</div>
      </div>
      <div class="meta-card">
        <div class="meta-label">Print Date</div>
        <div class="meta-val">${today}</div>
      </div>
      <div class="meta-card">
        <div class="meta-label">Notes</div>
        <div class="meta-val"></div>
      </div>
    </div>

    <div class="qr-wrap">
      ${
        qrSvg
          ? `${qrSvg}<div class="sn-text">${serialNo}</div>`
          : `<div class="sn-text" style="white-space: normal; font-size: 13pt;">${serialNo}</div>`
      }
    </div>
  </div>
</div>`;
}

function buildPrintScript(): string {
  return `
<script>
  window.onload = function() {
    setTimeout(function() {
      try {
        window.print();
      } catch (e) {
        console.error("Print dialog error:", e);
      } finally {
        setTimeout(function() {
          try { window.close(); } catch (_) {}
        }, 100);
      }
    }, 400);
  };
<\/script>`;
}

let lastPrintTriggerTime = 0;
const PRINT_THROTTLE_MS = 1200;

export function printMultipleLabels(labels: LabelData[]): void {
  if (!labels || labels.length === 0) return;

  const now = Date.now();
  if (now - lastPrintTriggerTime < PRINT_THROTTLE_MS) {
    console.warn(
      'Cetak label diabaikan: dialog cetak lain baru saja dibuka dalam 1.2 detik terakhir.',
    );
    return;
  }
  lastPrintTriggerTime = now;

  const win = window.open('', '_blank', 'width=1000,height=750');
  if (!win) {
    alert('Popup diblokir browser. Izinkan popup untuk mencetak label.');
    return;
  }

  const bodyParts = labels.map((d, i) => {
    const labelHtml = buildLabelHtml(d);
    const breakDiv = i < labels.length - 1 ? `<div class="page-break"></div>` : '';
    return labelHtml + breakDiv;
  });

  win.document.write(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Label Cetak (${labels.length})</title>
  <style>${STYLES}</style>
</head>
<body>
${bodyParts.join('\n')}
${buildPrintScript()}
</body>
</html>`);

  win.document.close();
}

export function printLabel(data: LabelData): void {
  printMultipleLabels([data]);
}
