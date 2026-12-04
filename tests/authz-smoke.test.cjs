// Smoke test otorisasi: login sebagai operator, pastikan setiap fn RPC
// dan endpoint execute DO mengembalikan 403.
//
// Penggunaan:
//   BASE_URL=http://localhost:3000 \
//   OPERATOR_EMAIL=operator@example.com \
//   OPERATOR_PASSWORD=secret \
//   node scripts/authz-smoke.test.cjs
//
// Membutuhkan server Next.js yang berjalan (npm run dev / npm run start)
// dan database Postgres yang terisi.

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const EMAIL = process.env.OPERATOR_EMAIL;
const PASSWORD = process.env.OPERATOR_PASSWORD;

if (!EMAIL || !PASSWORD) {
  console.error('Set OPERATOR_EMAIL dan OPERATOR_PASSWORD (env).');
  process.exit(2);
}

const PRIVILEGED_FNS = [
  'process_outbound',
  'process_chamber_transfer',
  'reserve_inventory',
  'release_inventory_reserve',
  'apply_opname_adjustment',
  'apply_all_opname_adjustments',
];

async function login() {
  // NextAuth credentials callback. Ambil cookie sesi.
  const res = await fetch(`${BASE_URL}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: EMAIL, password: PASSWORD, csrfToken: '' }),
    redirect: 'manual',
  });
  // NextAuth sets next-auth.session-token cookie
  const setCookie = res.headers.get('set-cookie') || '';
  const m = setCookie.match(/next-auth\.session-token=([^;]+)/);
  if (!m) {
    // coba variasi nama cookie (secure prefix)
    const m2 = setCookie.match(/__Secure-next-auth\.session-token=([^;]+)/);
    if (!m2) throw new Error('Login gagal: cookie sesi tidak ditemukan. Response: ' + res.status);
    return '__Secure-next-auth.session-token=' + m2[1];
  }
  return 'next-auth.session-token=' + m[1];
}

async function main() {
  const cookie = await login();
  console.log('Login OK. Cookie:', cookie.slice(0, 24) + '...');

  let failed = 0;
  const check = async (label, fn) => {
    const { status } = await fn();
    const ok = status === 403;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label} -> ${status}`);
    if (!ok) failed++;
  };

  for (const fn of PRIVILEGED_FNS) {
    await check(`RPC ${fn}`, async () => {
      const res = await fetch(`${BASE_URL}/api/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ fn, params: {} }),
      });
      return { status: res.status };
    });
  }

  // Unknown function -> 403 (default deny)
  await check('RPC unknown fn', async () => {
    const res = await fetch(`${BASE_URL}/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ fn: 'totally_unknown_fn', params: {} }),
    });
    return { status: res.status };
  });

  // DO execute
  await check('DO execute', async () => {
    const res = await fetch(`${BASE_URL}/api/delivery-orders/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ do_id: '00000000-0000-0000-0000-000000000000' }),
    });
    return { status: res.status };
  });

  // profiles basic should NOT leak email (200 OK but no email field)
  const profRes = await fetch(`${BASE_URL}/api/profiles?basic=true`, { headers: { Cookie: cookie } });
  if (profRes.ok) {
    const rows = await profRes.json();
    const leaked = Array.isArray(rows) && rows.some((r) => r.email !== undefined);
    console.log(`${leaked ? 'FAIL' : 'PASS'} profiles?basic no email leak`);
    if (leaked) failed++;
  }

  console.log(`\n${failed === 0 ? 'ALL PASS' : failed + ' FAILED'}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(2);
});