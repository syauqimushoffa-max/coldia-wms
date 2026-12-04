'use client';

type Option = { value: string; label: string };

export default function FilterSelect({
  label,
  value,
  onChange,
  options,
  placeholder = 'Semua',
  formatOption,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | Option)[];
  placeholder?: string;
  formatOption?: (value: string) => string;
}) {
  const normalized: Option[] = options.map((o) =>
    typeof o === 'string' ? { value: o, label: formatOption ? formatOption(o) : o } : o,
  );
  return (
    <div className="min-w-0">
      <label
        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
        style={{ color: 'var(--dim)' }}
      >
        {label}
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="form-input w-full text-xs py-1.5"
        style={value ? { borderColor: 'var(--accent)' } : undefined}
      >
        <option value="">{placeholder}</option>
        {normalized.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
