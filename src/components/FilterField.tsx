import type { ReactNode } from 'react';

// Satu sel pada grid filter laporan: label kecil di atas, kontrol (input/select) di bawah.
export default function FilterField({
  label,
  children,
  className = '',
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label
        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
        style={{ color: 'var(--dim)' }}
      >
        {label}
      </label>
      {children}
    </div>
  );
}
