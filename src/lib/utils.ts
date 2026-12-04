/** Konversi semua key object dari camelCase ke snake_case secara rekursif */
export function toSnake(obj: any): any {
  if (Array.isArray(obj)) return obj.map(toSnake);
  if (obj !== null && typeof obj === "object" && !(obj instanceof Date)) {
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [
        k.replace(/([A-Z])/g, "_$1").toLowerCase(),
        toSnake(v),
      ])
    );
  }
  return obj;
}

// Drizzle timestamp() (mode default "date") mensyaratkan objek Date di sisi driver
// (memanggil value.toISOString()). Client mengirim ISO string biasa lewat JSON,
// jadi harus dikonversi balik ke Date di sini sebelum masuk ke Drizzle — kalau tidak,
// insert/update ke kolom timestamp gagal dengan "value.toISOString is not a function".
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Konversi semua key object dari snake_case ke camelCase (untuk data masuk ke Drizzle) */
export function toCamel(obj: any): any {
  if (Array.isArray(obj)) return obj.map(toCamel);
  if (obj !== null && typeof obj === "object" && !(obj instanceof Date)) {
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [
        k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
        toCamel(v),
      ])
    );
  }
  if (typeof obj === "string" && ISO_DATETIME_RE.test(obj)) {
    return new Date(obj);
  }
  return obj;
}
