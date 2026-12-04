import type { ProductStatus } from '@/types';
import { AlertTriangle, Check, Pause } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const STATUS_CONFIG: Record<
  ProductStatus,
  {
    label: string;
    color: string;
    bg: string;
    border: string;
    icon: LucideIcon;
  }
> = {
  release: {
    label: 'Release',
    color: '#059669',
    bg: 'rgba(5,150,105,.12)',
    border: 'rgba(5,150,105,.4)',
    icon: Check,
  },
  hold: {
    label: 'Hold',
    color: '#d97706',
    bg: 'rgba(217,119,6,.12)',
    border: 'rgba(217,119,6,.4)',
    icon: Pause,
  },
  damage: {
    label: 'Damage',
    color: '#dc2626',
    bg: 'rgba(220,38,38,.12)',
    border: 'rgba(220,38,38,.4)',
    icon: AlertTriangle,
  },
};

export function ProductStatusBadge({
  status,
  showIcon = true,
  size = 'sm',
}: {
  status: ProductStatus | string;
  showIcon?: boolean;
  size?: 'xs' | 'sm';
}) {
  const cfg = STATUS_CONFIG[status as ProductStatus] || STATUS_CONFIG.release;
  const StatusIcon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded font-bold font-mono whitespace-nowrap
        ${size === 'xs' ? 'px-1 py-0 text-[11px]' : 'px-1.5 py-0.5 text-[11px]'}`}
      style={{
        background: cfg.bg,
        border: `1px solid ${cfg.border}`,
        color: cfg.color,
      }}
    >
      {showIcon && <StatusIcon size={size === 'xs' ? 11 : 12} strokeWidth={2} aria-hidden="true" />}
      {cfg.label}
    </span>
  );
}

export { STATUS_CONFIG };
