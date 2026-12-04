# Coldia WMS

Warehouse Management System untuk operasional Cold Storage (inbound, outbound, putaway, delivery order, transfer chamber, pindah gudang, stock opname, adjustment, peta gudang 3D, dan laporan stok).

## Stack

| Lapisan                  | Implementasi                              |
| ------------------------ | ----------------------------------------- |
| **Runtime & Bahasa**     | Node.js, TypeScript 5 (`strict` mode)     |
| **Framework Full-Stack** | Next.js 14.2.5 (App Router), React 18.3.1 |
| **Database**             | PostgreSQL (`pg`)                         |
| **ORM & Migrasi**        | Drizzle ORM, Drizzle Kit                  |
| **Autentikasi**          | NextAuth.js 4 (Credentials Provider, JWT) |
| **Styling**              | Tailwind CSS 3.4, PostCSS, Autoprefixer   |

---

## Teknologi

**Antarmuka & Pengalaman Pengguna**

- **UI & Animasi**: Ant Design (`antd`), Framer Motion, `next-themes`, `clsx`
- **Ikon**: `lucide-react`, `react-icons`
- **Efek Visual**: `react-glass-ui`, `react-liquid-glass-card`
- **Visualisasi 3D**: Three.js, `@react-three/fiber`, `@react-three/drei`

**Pemrosesan Media, Kode & Dokumen**

- **Pemindaian & Barcode/QR**: `quagga`, `jsbarcode`, `qrcode-generator`
- **Gambar & Ekspor Visual**: `sharp`, `html-to-image`
- **Spreadsheet**: SheetJS (`xlsx`)
- **Tanggal & Zona Waktu**: `date-fns`, `date-fns-tz`

**Keamanan & Utilitas**

- **Keamanan**: `bcryptjs` untuk hashing kredensial, serta HTTP security headers (`CSP`, `HSTS`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`)
- **Identifikasi Unik**: `uuid`

**Kualitas Kode & Tooling**

- **Linter & Formatter**: ESLint (`eslint-config-next`), Prettier

---

## Model

- **Model Arsitektur**: Aplikasi web full-stack monolitik berbasis Next.js App Router yang memisahkan antarmuka (Server & Client Components) dan layanan backend (API Route Handlers) dalam satu repositori, dengan dukungan Progressive Web App (PWA).
- **Model Data & Persistensi**: Basis data relasional PostgreSQL dengan skema terstruktur yang dikelola lewat Drizzle ORM, dipadukan dengan fungsi/prosedur PL/pgSQL di sisi database untuk menjaga konsistensi operasi transaksional.
- **Model Autentikasi & Akses**: Sesi stateless berbasis JSON Web Token (JWT) dengan verifikasi kredensial ter-hash dan kontrol akses berbasis peran (_Role-Based Access Control_) pada middleware serta API handler.
- **Model Deployment**: Output build `standalone` Next.js yang dioptimalkan untuk dijalankan sebagai proses Node.js mandiri (menggunakan PM2).
