# TODO: Perbaiki logika exp date lama di riwayat adjustment

## Steps

- [ ] 1. `src/lib/db/schema.ts` — tambah kolom `expDateOld: date('exp_date_old')` ke tabel `transactions`
- [ ] 2. `migrations/add_exp_date_old_to_transactions.sql` — buat migration SQL untuk kolom `exp_date_old`
- [ ] 3. `src/app/(dashboard)/adjustment/page.tsx` — simpan `exp_date_old` saat adjustment manual dibuat
- [ ] 4. `src/app/api/rpc/route.ts` — simpan `exp_date_old` (dari `opname_items.exp_date`) pada flow opname ADJ
- [ ] 5. `src/app/(dashboard)/riwayat-adjustment/page.tsx` — perbaiki baris 546-563: tampilkan `exp_date_old` di kolom "Exp Date Lama", `exp_date` di "Exp Date Baru"; update export & print
- [ ] 6. Verifikasi & testing
