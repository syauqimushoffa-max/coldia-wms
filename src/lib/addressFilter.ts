export function buildAddressOrFilter(
  query: string,
  fields: string[] = ["address"],
): string {
  const a = query.trim();
  return fields.flatMap((f) => [`${f}.eq.${a}`, `${f}.ilike.${a}.%`]).join(",");
}
