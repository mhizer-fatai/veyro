/** Converts DB timestamp values (Date | string | null) to ISO strings. */
export function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

/** Converts a DATE column (returned as string or Date) to YYYY-MM-DD. */
export function dateOnly(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

/** Ensures a numeric/bigint column is returned as a decimal string. */
export function numericString(value: unknown): string {
  if (value === null || value === undefined) return "0";
  return String(value);
}

/** Builds a parameterized `SET` clause from a patch object. */
export function buildUpdate(
  patch: Record<string, unknown>,
  startIndex = 1,
): { clauses: string[]; values: unknown[] } {
  const clauses: string[] = [];
  const values: unknown[] = [];
  let index = startIndex;
  for (const [column, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    clauses.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  return { clauses, values };
}
