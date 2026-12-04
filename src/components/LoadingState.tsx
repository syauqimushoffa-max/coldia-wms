'use client';

interface LoadingStateProps {
  /** @deprecated Label teks tidak ditampilkan lagi; pemuatan hanya animasi. */
  label?: string;
  fullScreen?: boolean;
  className?: string;
  /** Loader kecil inline (untuk tombol). */
  small?: boolean;
}

export default function LoadingState({
  fullScreen = false,
  className = '',
  small = false,
}: LoadingStateProps) {
  const loader = (
    <div className="dash-loader" aria-hidden="true">
      <span className="dash dash-1" />
      <span className="dash dash-2" />
      <span className="dash dash-3" />
      <span className="dash dash-4" />
    </div>
  );

  if (small) {
    return (
      <span
        role="status"
        aria-live="polite"
        aria-label="Memuat"
        className={`inline-flex items-center justify-center align-middle ${className}`}
      >
        <span className="dash-sm">{loader}</span>
      </span>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Memuat"
      className={`flex items-center justify-center ${
        fullScreen ? 'min-h-screen' : 'min-h-40'
      } ${className}`}
    >
      {loader}
    </div>
  );
}
