import { resolveOwnerColor } from '@/lib/ownerColor';

// Badge kode pemilik berwarna — dipakai di Inventory supaya pemilik mudah dibedakan.
export default function OwnerBadge({
  code,
  color,
  name,
}: {
  code?: string | null;
  color?: string | null;
  name?: string | null;
}) {
  if (!code) return <>—</>;
  const c = resolveOwnerColor(code, color);
  return (
    <span
      title={name || code}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-sans font-bold"
      style={{ background: `${c}26`, border: `1px solid ${c}99`, color: c }}
    >
      <span
        aria-hidden
        className="inline-block rounded-full"
        style={{ width: 7, height: 7, background: c }}
      />
      {code}
    </span>
  );
}
