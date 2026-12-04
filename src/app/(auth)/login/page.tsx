'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { Snowflake } from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle';

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;

    setLoading(true);
    setError('');

    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      });

      if (result?.error) {
        setError('Email atau password salah');
        setLoading(false);
        return;
      }

      router.push('/dashboard');
    } catch {
      setError('Login gagal diproses. Periksa koneksi lalu coba lagi.');
      setLoading(false);
    }
  }

  return (
    <div
      className="login-screen min-h-screen flex items-center justify-center p-4 relative overflow-hidden select-none"
      style={{
        background: 'var(--bg)',
      }}
    >
      <div className="absolute right-4 top-4 z-20 transition-transform duration-300 hover:scale-110">
        <ThemeToggle collapsed />
      </div>

      <div className="w-full max-w-sm z-10">
        <div className="text-center mb-8">
          <div className="mb-3 inline-flex items-center justify-center gap-2.5">
            <Snowflake
              size={30}
              strokeWidth={2.2}
              className="text-[color:var(--accent)]"
              aria-hidden="true"
            />
            <span className="text-2xl font-extrabold tracking-tight coldia-brand-text">
              Coldia WMS
            </span>
          </div>

          <h1 className="text-3xl font-bold" style={{ color: 'var(--text)' }}>
            Please sign in
          </h1>
          <p className="text-sm opacity-90 mt-1" style={{ color: 'var(--dim)' }}>
            Masuk ke akun Anda untuk mengakses Coldia WMS.
          </p>
        </div>

        <div
          className="rounded-xl p-6 relative"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            boxShadow: '0 12px 28px rgba(0, 0, 0, 0.14)',
          }}
        >
          <form onSubmit={handleLogin} className="space-y-4">
            {/* Input Email */}
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-sans font-medium tracking-widest mb-1.5"
                style={{ color: 'var(--text)' }}
              >
                EMAIL
              </label>
              <input
                id="email"
                type="email"
                required
                disabled={loading}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@coldiawms.com"
                className="w-full rounded-lg px-3.5 py-2.5 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-[#a54318] disabled:opacity-60"
                style={{
                  background: 'var(--white)',
                  border: '1px solid #4b5b51',
                  color: 'var(--only-black)',
                }}
                onFocus={(e) => (e.target.style.borderColor = '#a54318')}
                onBlur={(e) => (e.target.style.borderColor = '#4b5b51')}
              />
            </div>

            {/* Input Password */}
            <div>
              <label
                htmlFor="password"
                className="block text-xs font-sans font-medium tracking-widest mb-1.5"
                style={{ color: 'var(--text)' }}
              >
                PASSWORD
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  disabled={loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg px-3.5 py-2.5 pr-10 text-sm outline-none transition-all duration-200 focus:ring-2 focus:ring-[#a54318] disabled:opacity-60"
                  style={{
                    background: 'var(--white)',
                    border: '1px solid #4b5b51',
                    color: 'var(--only-black)',
                  }}
                  onFocus={(e) => (e.target.style.borderColor = '#a54318')}
                  onBlur={(e) => (e.target.style.borderColor = '#4b5b51')}
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-sm p-1 transition-transform active:scale-90 focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] rounded hover:opacity-80 disabled:opacity-50"
                  style={{ color: 'var(--coldia)' }}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? '🙈' : '👁️'}
                </button>
              </div>
            </div>

            {/* Error Notification Alert */}
            {error && (
              <div
                className="rounded-lg px-3.5 py-2 text-sm flex items-center gap-2 animate-[fadeIn_0.3s_ease-in-out]"
                style={{
                  background: 'rgba(255,92,53,.12)',
                  border: '1px solid rgba(255,92,53,.35)',
                  color: 'var(--accent3)',
                }}
              >
                <span>⚠️</span>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-11 rounded-lg py-3 font-semibold text-sm transition-colors flex items-center justify-center gap-2"
              style={{
                background: 'var(--header)',
                border: '1px solid var(--header)',
                color: 'var(--ws-1)',
                cursor: loading ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? (
                <>
                  <svg
                    className="animate-spin h-4 w-4 text-current"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                  <span>Memproses...</span>
                </>
              ) : (
                'Masuk ke Coldia WMS'
              )}
            </button>
          </form>
        </div>

        {/* Footer Text */}
        <p className="text-center text-xs mt-5 opacity-90" style={{ color: 'var(--coldia)' }}>
          Coldia WMS | Warehouse Management System
        </p>
      </div>
    </div>
  );
}
