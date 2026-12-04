'use client';

import { useMemo, useState } from 'react';

export interface SalesLineChartSeries {
  label: string;
  color: string;
  data: number[];
}

interface SalesLineChartProps {
  /** Label sumbu-X, satu per titik data (mis. tanggal singkat "6 Agu") */
  labels: string[];
  /** Satu atau lebih seri data, semua harus punya panjang == labels.length */
  series: SalesLineChartSeries[];
  height?: number;
}

// Lebar viewBox tetap — SVG di-scale otomatis ke 100% lebar kontainer,
// jadi ini cuma sistem koordinat internal, bukan ukuran render sebenarnya.
const VB_W = 760;

export function SalesLineChart({ labels, series, height = 240 }: SalesLineChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const animKey = labels.join('|') + '::' + series.map((s) => s.data.join(',')).join('|');

  const pad = { top: 16, right: 10, bottom: 24, left: 30 };
  const chartW = VB_W - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;
  const n = labels.length;

  const maxVal = useMemo(() => {
    let m = 0;
    for (const s of series) for (const v of s.data) if (v > m) m = v;
    return m;
  }, [series]);

  const niceMax = useMemo(() => {
    if (maxVal <= 0) return 10;
    const raw = maxVal * 1.15;
    const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    const steps = [1, 2, 2.5, 5, 10];
    for (const s of steps) {
      const candidate = s * magnitude;
      if (candidate >= raw) return candidate;
    }
    return raw;
  }, [maxVal]);

  function xAt(i: number) {
    if (n <= 1) return pad.left + chartW / 2;
    return pad.left + (chartW * i) / (n - 1);
  }
  function yAt(v: number) {
    return pad.top + chartH - (v / niceMax) * chartH;
  }

  const GRID_STEPS = 4;
  const gridValues = Array.from({ length: GRID_STEPS + 1 }, (_, i) => (niceMax / GRID_STEPS) * i);
  const colWidth = n > 1 ? chartW / (n - 1) : chartW;

  const hasData = maxVal > 0;

  return (
    <div className="relative">
      {series.length > 1 && (
        <div className="flex items-center gap-4 mb-2 px-1 flex-wrap">
          {series.map((s, i) => (
            <div
              key={i}
              className="flex items-center gap-1.5 text-[11px] font-semibold"
              style={{ color: 'var(--dim)' }}
            >
              <span
                className="inline-block w-2.5 h-2.5 rounded-full"
                style={{ background: s.color }}
              />
              {s.label}
            </div>
          ))}
        </div>
      )}

      <svg
        viewBox={`0 0 ${VB_W} ${height}`}
        width="100%"
        height={height}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* grid + label sumbu-Y */}
        {gridValues.map((v, i) => (
          <g key={i}>
            <line
              x1={pad.left}
              x2={VB_W - pad.right}
              y1={yAt(v)}
              y2={yAt(v)}
              stroke="var(--border)"
              strokeWidth={1}
              strokeDasharray={i === 0 ? undefined : '3,3'}
            />
            <text
              x={pad.left - 6}
              y={yAt(v) + 3}
              textAnchor="end"
              fontSize={9}
              fontFamily="monospace"
              fill="var(--dim)"
            >
              {Math.round(v).toLocaleString('id')}
            </text>
          </g>
        ))}

        {/* label sumbu-X */}
        {labels.map((l, i) => {
          // Hindari label berdesakan kalau titik data banyak
          if (n > 10 && i % 2 !== 0 && i !== n - 1) return null;
          return (
            <text
              key={i}
              x={xAt(i)}
              y={height - 6}
              textAnchor="middle"
              fontSize={9}
              fontFamily="monospace"
              fill="var(--dim)"
            >
              {l}
            </text>
          );
        })}

        {!hasData ? (
          <text
            x={pad.left + chartW / 2}
            y={pad.top + chartH / 2}
            textAnchor="middle"
            fontSize={11}
            fill="var(--dim)"
          >
            Belum ada data pada periode ini
          </text>
        ) : (
          <>
            {/* garis tren: pathLength=1 + dashoffset dianimasikan (draw-in) */}
            {series.map((s, si) => {
              const d = s.data.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i)},${yAt(v)}`).join(' ');
              return (
                <path
                  key={`${si}-${animKey}`}
                  className="chart-line-animate"
                  d={d}
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={0}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              );
            })}

            {/* titik data */}
            {series.map((s, si) =>
              s.data.map((v, i) => (
                <circle
                  key={`${si}-${i}-${animKey}`}
                  className="chart-dot-animate"
                  style={{ animationDelay: `${Math.min(i * 24, 900)}ms` }}
                  cx={xAt(i)}
                  cy={yAt(v)}
                  r={hoverIdx === i ? 4 : 2.5}
                  fill={s.color}
                  stroke="var(--panel)"
                  strokeWidth={1}
                />
              )),
            )}
          </>
        )}

        {/* garis vertikal saat hover */}
        {hoverIdx !== null && (
          <line
            x1={xAt(hoverIdx)}
            x2={xAt(hoverIdx)}
            y1={pad.top}
            y2={pad.top + chartH}
            stroke="var(--accent)"
            strokeWidth={1}
            strokeDasharray="3,3"
            opacity={0.5}
          />
        )}

        {/* kolom transparan untuk deteksi hover per titik */}
        {labels.map((_, i) => (
          <rect
            key={i}
            x={xAt(i) - colWidth / 2}
            y={pad.top}
            width={colWidth}
            height={chartH}
            fill="transparent"
            onMouseEnter={() => setHoverIdx(i)}
          />
        ))}
      </svg>

      {hoverIdx !== null && (
        <div
          className="absolute pointer-events-none rounded-md px-2.5 py-1.5 text-[11px] font-mono shadow-lg z-10"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            color: 'var(--dim)',
            left: `${(xAt(hoverIdx) / VB_W) * 100}%`,
            top: 4,
            transform:
              hoverIdx === 0
                ? 'translateX(0)'
                : hoverIdx >= n - 1
                  ? 'translateX(-100%)'
                  : 'translateX(-50%)',
            whiteSpace: 'nowrap',
          }}
        >
          <div className="font-bold mb-1" style={{ color: 'var(--dim)' }}>
            {labels[hoverIdx]}
          </div>
          {series.map((s, si) => (
            <div key={si} className="flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full" style={{ background: s.color }} />
              <span style={{ color: 'var(--dim)' }}>{s.label}:</span>
              <span className="font-bold">{(s.data[hoverIdx] ?? 0).toLocaleString('id')}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
