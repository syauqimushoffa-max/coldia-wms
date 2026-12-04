import { NextResponse } from 'next/server';

export function dbErrorResponse(err: any) {
  console.error(err);

  const pgErr = err?.cause ?? err;

  const code = pgErr?.code;
  let message: string = pgErr?.message || err?.message || 'Terjadi kesalahan pada database';

  if (code === '23505') {
    message = `Data duplikat (unique constraint)${pgErr?.detail ? `: ${pgErr.detail}` : ''}`;
  } else if (code === '23503') {
    message = `Masih terhubung ke data lain (foreign key)${pgErr?.detail ? `: ${pgErr.detail}` : ''}`;
  } else if (code === '23502') {
    message = `Field wajib belum terisi${pgErr?.column ? ` (${pgErr.column})` : ''}`;
  } else if (code === '23514') {
    message = `Melanggar batasan data (check constraint)${pgErr?.constraint ? ` "${pgErr.constraint}"` : ''}${pgErr?.detail ? `: ${pgErr.detail}` : ''}`;
  }

  return NextResponse.json({ error: message, code }, { status: 500 });
}
