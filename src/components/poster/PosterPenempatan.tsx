'use client';

import React, { useState } from 'react';
import {
  Ban,
  ClipboardList,
  Hand,
  Lightbulb,
  Lock,
  Package,
  Scale,
  Snowflake,
  Tag,
  Zap,
} from 'lucide-react';
import './PosterPenempatan.css';

// ── Data Types ──────────────────────────────────────────────────────
interface WhyCard {
  icon: React.ElementType;
  title: string;
  desc: string;
  accent: string;
}

interface ZoneLegend {
  zone: string;
  code: string;
  bg: string;
  color: string;
  dimColor: string;
  threshold: string;
  desc: string;
  pctText: string;
  details: string;
}

interface StepItem {
  id: string;
  num: string;
  title: string;
  desc: string;
  detailTips: string;
  tag: string;
  tagStyle: React.CSSProperties;
}

interface RuleCard {
  num: string;
  icon: React.ElementType;
  title: string;
  text: string;
  category: 'ibadah' | 'sop' | 'safety';
}

// ── Static Data ─────────────────────────────────────────────────────
const WHY_CARDS: WhyCard[] = [
  {
    icon: Snowflake,
    title: 'Jaga Cold Chain',
    desc: 'Produk yang terlalu sering berpindah tangan meningkatkan risiko fluktuasi suhu. Penempatan yang tepat menjaga suhu dan kualitas produk.',
    accent: 'var(--cold, #74d3f4)',
  },
  {
    icon: Zap,
    title: 'Picking Lebih Cepat',
    desc: 'Operator tidak perlu menyisir seluruh gudang. Fast-mover di depan = jarak tempuh minimal, outbound maksimal.',
    accent: 'var(--rust, #ff7b54)',
  },
  {
    icon: Package,
    title: 'FEFO Terjaga',
    desc: 'Sistem zonasi memudahkan penerapan First Expired First Out. Produk mendekati expired lebih mudah terlihat dan diprioritaskan keluar.',
    accent: 'var(--gold, #ffb800)',
  },
];

const ZONE_LEGENDS: ZoneLegend[] = [
  {
    zone: 'ZONA A',
    code: 'A',
    bg: 'rgba(116, 211, 244, 0.15)',
    color: '#74d3f4',
    dimColor: 'var(--text-muted)',
    threshold: '≥ 5% per SKU',
    desc: 'Dekat pintu — level bawah rak',
    pctText: '~50% Volume',
    details: 'Khusus barang Fast-Mover. Batasi maksimal 10-15 SKU prime agar area tidak sesak.',
  },
  {
    zone: 'ZONA B',
    code: 'B',
    bg: 'rgba(97, 127, 0, 0.15)',
    color: '#99cc00',
    dimColor: 'var(--text-muted)',
    threshold: '2% – 5% per SKU',
    desc: 'Tengah dekat — level tengah',
    pctText: '~30% Volume',
    details:
      'Untuk barang Mid-Range. Aksesibilitas sedang untuk menyeimbangkan beban jalan picker.',
  },
  {
    zone: 'ZONA C',
    code: 'C',
    bg: 'rgba(236, 72, 153, 0.15)',
    color: '#ec4899',
    dimColor: 'var(--text-muted)',
    threshold: '0.5% – 2% per SKU',
    desc: 'Tengah jauh — rak atas',
    pctText: '~15% Volume',
    details: 'Barang Slow-Mover. Tempatkan pada ketinggian sedang hingga atas rak.',
  },
  {
    zone: 'ZONA D',
    code: 'D',
    bg: 'rgba(156, 163, 175, 0.15)',
    color: '#9ca3af',
    dimColor: 'var(--text-muted)',
    threshold: '< 0.5% per SKU',
    desc: 'Pojok belakang — rak paling atas',
    pctText: '~5% Volume',
    details: 'Barang Very Slow / Dead Stock. Hanya diisi stok ekor agar tidak mengganggu rotasi.',
  },
];

const STEPS: StepItem[] = [
  {
    id: 'step-1',
    num: '01',
    title: 'Hitung Persentase Volume per SKU',
    desc: 'Hitung kontribusi volume SKU terhadap total stok dari data transaksi 30–90 hari terakhir.',
    detailTips:
      'Gunakan formula standar: (Qty SKU / Total Qty Semua SKU) × 100%. Lakukan rekapitulasi data setiap akhir bulan.',
    tag: 'Rumus: (Qty SKU / Total Qty Semua SKU) × 100%',
    tagStyle: {
      background: 'rgba(116, 211, 244, 0.1)',
      color: '#74d3f4',
      border: '1px solid rgba(116, 211, 244, 0.2)',
    },
  },
  {
    id: 'step-2',
    num: '02',
    title: 'Tentukan Zona berdasarkan Threshold',
    desc: 'Tetapkan batas zona sesuai persentase kontribusi volume barang.',
    detailTips:
      '≥5% → Zona A, 2–5% → Zona B, 0.5–2% → Zona C, <0.5% → Zona D. Pastikan Zona A tidak memuat lebih dari 15 SKU prime.',
    tag: 'Review threshold tiap bulan — volume SKU berubah seiring season',
    tagStyle: {
      background: 'rgba(97, 127, 0, 0.1)',
      color: '#99cc00',
      border: '1px solid rgba(97, 127, 0, 0.2)',
    },
  },
  {
    id: 'step-3',
    num: '03',
    title: 'Assign Alamat Rak Sebelum Produk Masuk',
    desc: 'Setiap PO inbound harus sudah memiliki alamat slot rak di WMS sebelum barang fisik tiba.',
    detailTips:
      'Sistem WMS akan menyarankan slot berdasarkan ketersediaan zona. Operator tinggal mengikuti petunjuk sistem.',
    tag: 'Pre-assign di sistem WMS saat PO dibuat',
    tagStyle: {
      background: 'rgba(236, 72, 153, 0.1)',
      color: '#ec4899',
      border: '1px solid rgba(236, 72, 153, 0.2)',
    },
  },
  {
    id: 'step-4',
    num: '04',
    title: 'Pisahkan SKU per Kategori dalam Satu Zona',
    desc: 'Kelompokkan SKU berdasarkan kluster kategori (Category Clustering).',
    detailTips:
      'Contoh: Blok FamilyMart, Blok Salam, dan Blok Zaitun dipisahkan meskipun berada di dalam Zona A yang sama.',
    tag: 'Category clustering — standar Amazon & logistik modern',
    tagStyle: {
      background: 'rgba(236, 72, 153, 0.1)',
      color: '#ec4899',
      border: '1px solid rgba(236, 72, 153, 0.2)',
    },
  },
  {
    id: 'step-5',
    num: '05',
    title: 'Terapkan FEFO dalam Setiap Slot',
    desc: 'Produk dengan tanggal expired paling awal wajib diletakkan di posisi paling depan / bawah.',
    detailTips:
      'Saat restocking, geser stok lama ke posisi depan terlebih dahulu sebelum menaruh stok baru di belakang.',
    tag: 'First Expired First Out — wajib untuk cold storage',
    tagStyle: {
      background: 'rgba(116, 211, 244, 0.1)',
      color: '#74d3f4',
      border: '1px solid rgba(116, 211, 244, 0.2)',
    },
  },
  {
    id: 'step-6',
    num: '06',
    title: 'Review dan Relokasi Berkala',
    desc: 'Evaluasi data aktual pergerakan SKU bulanan untuk promosi atau demosi zona.',
    detailTips:
      'SKU yang naik volume dipindahkan ke zona depan, SKU yang turun dipindah ke belakang. Lakukakan di luar jam sibuk picking.',
    tag: 'Jadwal relokasi: bulanan / setelah opname',
    tagStyle: {
      background: 'rgba(97, 127, 0, 0.1)',
      color: '#99cc00',
      border: '1px solid rgba(97, 127, 0, 0.2)',
    },
  },
];

const RULES: RuleCard[] = [
  {
    num: '01',
    icon: Hand,
    title: '1. Niatkan Kerja sebagai Ibadah',
    text: 'Sebelum memulai kerja, awali dengan niat yang tulus — bahwa setiap karton yang kamu tempatkan dengan benar adalah bagian dari amanah. Bekerja jujur dan tertib adalah bentuk ibadah.',
    category: 'ibadah',
  },
  {
    num: '02',
    icon: Ban,
    title: '2. Jangan Campur Zona',
    text: "SKU Zona A tidak boleh 'numpang' di slot Zona C secara langsung jika Zona A penuh. Gunakan slot cadangan di Zona B yang terdekat.",
    category: 'sop',
  },
  {
    num: '03',
    icon: Tag,
    title: '3. Label Setiap Slot',
    text: 'Setiap slot fisik wajib memiliki barcode/label alamat yang identik dengan sistem WMS. Tidak ada slot tanpa alamat, tidak ada alamat tanpa slot.',
    category: 'sop',
  },
  {
    num: '04',
    icon: ClipboardList,
    title: '4. Catat Setiap Perpindahan',
    text: 'Relokasi fisik tanpa transaksi pencatatan di WMS dianggap tidak sah dan merusak akurasi inventaris.',
    category: 'sop',
  },
  {
    num: '05',
    icon: Scale,
    title: '5. Berat Besar di Level Bawah',
    text: 'Barang berat & bervolume besar wajib diletakkan di Level 1 & 2. Level atas khusus untuk produk ringan guna mencegah kecelakaan kerja.',
    category: 'safety',
  },
  {
    num: '06',
    icon: Lock,
    title: '6. Pisahkan Produk Hold & Damage',
    text: 'Barang berstatus Hold atau Damage wajib dipisahkan ke karantina khusus dan dikunci sistem agar tidak sengaja ter-picking.',
    category: 'safety',
  },
];

// ── Main Component ──────────────────────────────────────────────────
export default function PosterPenempatan() {
  // State Interaktif
  const [selectedZone, setSelectedZone] = useState<string | null>('A');
  const [expandedStep, setExpandedStep] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  // State Kalkulator SKU
  const [skuQty, setSkuQty] = useState<string>('');
  const [totalQty, setTotalQty] = useState<string>('');

  // Helper Kalkulator Zonasi
  const calculateZoneResult = () => {
    const qty = parseFloat(skuQty);
    const total = parseFloat(totalQty);

    if (isNaN(qty) || isNaN(total) || total <= 0 || qty < 0) return null;

    const percentage = (qty / total) * 100;
    if (percentage >= 5) {
      return {
        zone: 'ZONA A',
        color: '#74d3f4',
        pct: percentage.toFixed(2),
        desc: 'Fast-Mover! Penempatan: Dekat pintu & level rak bawah.',
      };
    } else if (percentage >= 2) {
      return {
        zone: 'ZONA B',
        color: '#99cc00',
        pct: percentage.toFixed(2),
        desc: 'Mid-Range. Penempatan: Area tengah & level rak tengah.',
      };
    } else if (percentage >= 0.5) {
      return {
        zone: 'ZONA C',
        color: '#ec4899',
        pct: percentage.toFixed(2),
        desc: 'Slow-Mover. Penempatan: Area tengah-jauh / rak atas.',
      };
    } else {
      return {
        zone: 'ZONA D',
        color: '#9ca3af',
        pct: percentage.toFixed(2),
        desc: 'Very Slow / Ekor. Penempatan: Pojok belakang / rak teratas.',
      };
    }
  };

  const calcResult = calculateZoneResult();

  // Filter Rules berdasarkan Tab & Search
  const filteredRules = RULES.filter((r) => {
    const matchesCategory = selectedCategory === 'all' || r.category === selectedCategory;
    const matchesSearch =
      r.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.text.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="poster-root">
      <div className="poster-wrap">
        {/* ══ HERO ══ */}
        <section className="poster-hero">
          <div className="poster-hero-eyebrow">
            Cold Storage WMS — Panduan Interaktif Operasional
          </div>
          <h1>
            Strategi <span>Penempatan</span> Barang
          </h1>
          <p className="poster-hero-sub">
            Penempatan yang salah merusak cold chain, memperlambat picking, dan menguras margin.
            Gunakan simulasi & panduan interaktif di bawah ini.
          </p>

          <div className="poster-stat-row">
            {[
              { num: '30%', label: 'Hemat waktu picking' },
              { num: '4×', label: 'Zonasi prioritas' },
              { num: '80%', label: 'Volume di zona A+B' },
            ].map((s) => (
              <div key={s.label} className="poster-stat-chip">
                <span className="poster-stat-num">{s.num}</span>
                <span className="poster-stat-label">{s.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* ══ INTERACTIVE SKU CALCULATOR WIDGET ══ */}
        <section className="poster-calc-section" style={calcSectionStyle}>
          <div className="poster-section-heading">🧮 Simulasikan Lokasi Zona SKU Anda</div>
          <p style={{ fontSize: '14px', opacity: 0.8, marginBottom: '16px' }}>
            Masukkan Qty SKU dan Total Qty Stok Gudang untuk menentukan alokasi zona otomatis.
          </p>

          <div style={calcGridStyle}>
            <div style={inputGroupStyle}>
              <label style={labelStyle}>Qty Volume SKU Ini:</label>
              <input
                type="number"
                placeholder="Contoh: 500"
                value={skuQty}
                onChange={(e) => setSkuQty(e.target.value)}
                style={inputStyle}
              />
            </div>
            <div style={inputGroupStyle}>
              <label style={labelStyle}>Total Qty Semua SKU Gudang:</label>
              <input
                type="number"
                placeholder="Contoh: 10000"
                value={totalQty}
                onChange={(e) => setTotalQty(e.target.value)}
                style={inputStyle}
              />
            </div>
          </div>

          {calcResult && (
            <div
              style={{
                ...calcResultBoxStyle,
                borderColor: calcResult.color,
                background: 'rgba(0,0,0,0.3)',
              }}
            >
              <div style={{ fontSize: '14px' }}>
                Kontribusi SKU: <strong>{calcResult.pct}%</strong> dari Total Stock
              </div>
              <div
                style={{
                  fontSize: '22px',
                  fontWeight: 'bold',
                  color: calcResult.color,
                  marginTop: '4px',
                }}
              >
                Rekomendasi: {calcResult.zone}
              </div>
              <div style={{ fontSize: '13px', marginTop: '4px', opacity: 0.9 }}>
                <Lightbulb size={14} strokeWidth={1.8} aria-hidden="true" /> {calcResult.desc}
              </div>
            </div>
          )}
        </section>

        {/* ══ WHY ══ */}
        <section className="poster-why-section">
          <div className="poster-section-heading">Mengapa Penempatan Strategis Penting</div>
          <div className="poster-why-grid">
            {WHY_CARDS.map((c) => (
              <div
                key={c.title}
                className="poster-why-card"
                style={{ '--card-accent': c.accent } as React.CSSProperties}
              >
                <span className="poster-why-icon">
                  <c.icon size={22} strokeWidth={1.8} aria-hidden="true" />
                </span>
                <div className="poster-why-title">{c.title}</div>
                <p className="poster-why-desc">{c.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ══ INTERACTIVE ZONE MAP ══ */}
        <section className="poster-zone-section">
          <div className="poster-section-heading">
            Pembagian Zona Gudang (Klik Zona untuk Detail)
          </div>

          <div className="poster-zone-map-wrap">
            <div className="poster-zone-map-sublabel">
              Coldia WMS — Interaktif Map
            </div>

            <div className="poster-zone-row" style={{ cursor: 'pointer' }}>
              {/* Zona A */}
              <div
                className={`poster-zone-block ${selectedZone === 'A' ? 'active' : ''}`}
                onClick={() => setSelectedZone('A')}
                style={{
                  flex: 1,
                  background: selectedZone === 'A' ? 'rgba(116, 211, 244, 0.25)' : 'var(--panel)',
                  outline: selectedZone === 'A' ? '2px solid #74d3f4' : 'none',
                  transition: 'all 0.2s ease',
                }}
              >
                <div className="poster-zone-tag" style={{ fontSize: 42, color: '#74d3f4' }}>
                  A
                </div>
                <div className="poster-zone-pct" style={{ fontSize: 13 }}>
                  ~50%
                </div>
                <div className="poster-zone-name" style={{ fontSize: 10 }}>
                  Fast-mover
                </div>
              </div>

              {/* Zona B */}
              <div
                className={`poster-zone-block ${selectedZone === 'B' ? 'active' : ''}`}
                onClick={() => setSelectedZone('B')}
                style={{
                  width: '30%',
                  background: selectedZone === 'B' ? 'rgba(97, 127, 0, 0.25)' : 'var(--panel)',
                  outline: selectedZone === 'B' ? '2px solid #99cc00' : 'none',
                  transition: 'all 0.2s ease',
                }}
              >
                <div className="poster-zone-tag" style={{ color: '#99cc00' }}>
                  B
                </div>
                <div className="poster-zone-pct">~30%</div>
                <div className="poster-zone-name">Mid-range</div>
              </div>

              {/* Zona C */}
              <div
                className={`poster-zone-block ${selectedZone === 'C' ? 'active' : ''}`}
                onClick={() => setSelectedZone('C')}
                style={{
                  width: '19%',
                  background: selectedZone === 'C' ? 'rgba(236, 72, 153, 0.25)' : 'var(--panel2)',
                  outline: selectedZone === 'C' ? '2px solid #ec4899' : 'none',
                  transition: 'all 0.2s ease',
                }}
              >
                <div className="poster-zone-tag" style={{ fontSize: 26, color: '#ec4899' }}>
                  C
                </div>
                <div className="poster-zone-pct">~15%</div>
                <div className="poster-zone-name">Slow</div>
              </div>

              {/* Zona D */}
              <div
                className={`poster-zone-block ${selectedZone === 'D' ? 'active' : ''}`}
                onClick={() => setSelectedZone('D')}
                style={{
                  width: '6%',
                  background: selectedZone === 'D' ? 'rgba(156, 163, 175, 0.25)' : 'var(--bg)',
                  outline: selectedZone === 'D' ? '2px solid #9ca3af' : 'none',
                  transition: 'all 0.2s ease',
                }}
              >
                <div className="poster-zone-tag" style={{ fontSize: 20 }}>
                  D
                </div>
                <div className="poster-zone-pct">~5%</div>
                <div className="poster-zone-name" style={{ fontSize: 8 }}>
                  Ekor
                </div>
              </div>
            </div>
          </div>

          {/* Dynamic Active Zone Details */}
          {selectedZone && (
            <div style={activeZoneDetailStyle}>
              {(() => {
                const z = ZONE_LEGENDS.find((item) => item.code === selectedZone);
                if (!z) return null;
                return (
                  <div>
                    <h4 style={{ color: z.color, margin: '0 0 6px 0', fontSize: '18px' }}>
                      📌 Info Terpilih: {z.zone} ({z.threshold})
                    </h4>
                    <p style={{ margin: '0 0 4px 0', fontSize: '14px' }}>
                      <strong>Lokasi Physical:</strong> {z.desc}
                    </p>
                    <p style={{ margin: 0, fontSize: '13px', opacity: 0.85 }}>
                      <strong>Instruksi Operasional:</strong> {z.details}
                    </p>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Zone Legend */}
          <div className="poster-zone-legend">
            {ZONE_LEGENDS.map((z) => (
              <div
                key={z.zone}
                className="poster-zone-legend-item"
                onClick={() => setSelectedZone(z.code)}
                style={{
                  background: z.bg,
                  cursor: 'pointer',
                  border:
                    selectedZone === z.code ? `1px solid ${z.color}` : '1px solid transparent',
                  transition: 'all 0.2s ease',
                }}
              >
                <div className="poster-zone-legend-title" style={{ color: z.color }}>
                  {z.zone}
                </div>
                <div className="poster-zone-legend-desc" style={{ color: z.dimColor }}>
                  {z.threshold}
                  <br />
                  {z.desc}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ══ INTERACTIVE STEPS ACCORDION ══ */}
        <section className="poster-steps-section">
          <div className="poster-section-heading">
            Tata Cara Penempatan Barang (Klik untuk Detail)
          </div>
          <div className="poster-steps-list">
            {STEPS.map((s) => {
              const isExpanded = expandedStep === s.id;
              return (
                <div
                  key={s.num}
                  className="poster-step-item"
                  onClick={() => setExpandedStep(isExpanded ? null : s.id)}
                  style={{
                    cursor: 'pointer',
                    borderLeft: isExpanded ? '4px solid var(--accent, #74d3f4)' : 'none',
                    background: isExpanded ? 'rgba(255,255,255,0.03)' : 'transparent',
                    padding: '12px',
                    borderRadius: '6px',
                    marginBottom: '8px',
                    transition: 'all 0.2s ease',
                  }}
                >
                  <div className="poster-step-num">{s.num}</div>
                  <div style={{ flex: 1 }}>
                    <div
                      className="poster-step-title"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <span>{s.title}</span>
                      <span style={{ fontSize: '12px', opacity: 0.6 }}>
                        {isExpanded ? '▲ Tutup' : '▼ Pelajari'}
                      </span>
                    </div>

                    <p className="poster-step-desc" style={{ margin: '6px 0' }}>
                      {s.desc}
                    </p>

                    {isExpanded && (
                      <div
                        style={{
                          margin: '10px 0',
                          padding: '10px',
                          background: 'rgba(0, 0, 0, 0.2)',
                          borderRadius: '4px',
                          fontSize: '13px',
                          lineHeight: '1.5',
                        }}
                      >
                        <strong>💡 TIPS PELAKSANAAN:</strong>
                        <div>{s.detailTips}</div>
                      </div>
                    )}

                    <span className="poster-step-tag" style={s.tagStyle}>
                      {s.tag}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ══ SEARCHABLE & FILTERABLE RULES ══ */}
        <section className="poster-rules-section">
          <div className="poster-section-heading">Aturan Operasional Gudang</div>

          {/* Filter Bar */}
          <div style={filterBarContainerStyle}>
            <input
              type="text"
              placeholder="🔍 Cari SOP / Aturan..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={searchInputStyle}
            />

            <div style={tabContainerStyle}>
              {[
                { id: 'all', label: 'Semua Aturan' },
                { id: 'ibadah', label: '🤲 Niat & Etika' },
                { id: 'sop', label: '🏷️ SOP System' },
                { id: 'safety', label: '⚖️ Keselamatan' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSelectedCategory(tab.id)}
                  style={{
                    ...tabButtonStyle,
                    background:
                      selectedCategory === tab.id
                        ? 'var(--accent, #74d3f4)'
                        : 'rgba(255,255,255,0.05)',
                    color: selectedCategory === tab.id ? '#000' : '#fff',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Rules Grid */}
          <div className="poster-rules-grid">
            {filteredRules.length > 0 ? (
              filteredRules.map((r) => (
                <div
                  key={r.num}
                  className={`poster-rule-card${r.category === 'ibadah' ? ' poster-rule-card--ibadah' : ''}`}
                  data-num={r.category === 'ibadah' ? undefined : r.num}
                >
                  <span className="poster-rule-emoji">
                    <r.icon size={20} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <div className="poster-rule-title">{r.title}</div>
                  <p className="poster-rule-text">
                    {r.text}
                    {r.category === 'ibadah' && (
                      <em className="poster-rule-hadith">
                        &quot;Sesungguhnya Allah mencintai salah seorang di antara kamu yang apabila
                        melakukan suatu pekerjaan, dilakukan dengan itqan (sungguh-sungguh dan
                        sempurna).&quot; — HR. Baihaqi
                      </em>
                    )}
                  </p>
                </div>
              ))
            ) : (
              <div
                style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '20px', opacity: 0.6 }}
              >
                Aturan tidak ditemukan untuk kata kunci tersebut.
              </div>
            )}
          </div>
        </section>

        {/* ══ FOOTER ══ */}
        <div className="poster-bottom-strip">
          <div className="poster-bottom-brand">Coldia WMS</div>
          <div className="poster-bottom-meta">Panduan Interaktif Operasional Warehouse</div>
          <div className="poster-bottom-note">Berlaku untuk semua gudang</div>
        </div>
      </div>
    </div>
  );
}

// ── Inline Helper Styles untuk Komponen Interaktif Baru ─────────────
const calcSectionStyle: React.CSSProperties = {
  background: 'rgba(255, 255, 255, 0.03)',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  borderRadius: '12px',
  padding: '20px',
  marginBottom: '32px',
};

const calcGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: '16px',
  marginBottom: '16px',
};

const inputGroupStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
};

const labelStyle: React.CSSProperties = {
  fontSize: '12px',
  fontWeight: 600,
  opacity: 0.85,
};

const inputStyle: React.CSSProperties = {
  background: 'rgba(0, 0, 0, 0.3)',
  border: '1px solid rgba(255, 255, 255, 0.15)',
  borderRadius: '6px',
  padding: '10px 12px',
  color: '#fff',
  outline: 'none',
};

const calcResultBoxStyle: React.CSSProperties = {
  borderLeft: '4px solid',
  padding: '12px 16px',
  borderRadius: '6px',
  marginTop: '12px',
};

const activeZoneDetailStyle: React.CSSProperties = {
  background: 'rgba(0, 0, 0, 0.3)',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  borderRadius: '8px',
  padding: '14px 18px',
  margin: '16px 0',
};

const filterBarContainerStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  marginBottom: '20px',
};

const searchInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: '6px',
  border: '1px solid rgba(255,255,255,0.15)',
  background: 'rgba(0,0,0,0.3)',
  color: '#fff',
  outline: 'none',
};

const tabContainerStyle: React.CSSProperties = {
  display: 'flex',
  gap: '8px',
  flexWrap: 'wrap',
};

const tabButtonStyle: React.CSSProperties = {
  padding: '6px 14px',
  borderRadius: '20px',
  border: 'none',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  transition: 'all 0.2s ease',
};
