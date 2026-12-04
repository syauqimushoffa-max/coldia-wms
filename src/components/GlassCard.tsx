'use client';

import { motion } from 'framer-motion';

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  /** Animasi masuk saat kartu pertama kali di-render. */
  animateIn?: boolean;
}

/**
 * Kartu kaca (glass card): latar translusen + backdrop blur.
 * Pakai framer-motion untuk animasi masuk. Digunakan sebagai contoh
 * penerapan tema kaca di Setting > Tema.
 */
export default function GlassCard({
  children,
  className,
  animateIn = true,
}: GlassCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className={`glass rounded-xl ${className ?? ''}`}
    >
      {children}
    </motion.div>
  );
}
