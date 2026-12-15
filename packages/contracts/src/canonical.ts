/**
 * Canonical JSON for protocol data. Match JSON's omission and null handling, then sort object
 * keys explicitly: JS object enumeration alone reorders keys that look like integer indices.
 */
export function canonicalJson(value: unknown): string {
  function encode(input: unknown): string | undefined {
    if (input === null || typeof input === 'string' || typeof input === 'boolean' || typeof input === 'number') {
      return JSON.stringify(input);
    }
    if (typeof input === 'undefined' || typeof input === 'function' || typeof input === 'symbol') return undefined;
    if (typeof input === 'bigint') throw new TypeError('Encode integer seeds as decimal text before serializing.');
    if (Array.isArray(input)) return `[${Array.from(input, (item) => encode(item) ?? 'null').join(',')}]`;
    if (typeof input === 'object') {
      const record = input as Record<string, unknown>;
      const entries = Object.keys(record).sort().flatMap((key) => {
        const encoded = encode(record[key]);
        return encoded === undefined ? [] : [`${JSON.stringify(key)}:${encoded}`];
      });
      return `{${entries.join(',')}}`;
    }
    return undefined;
  }

  const result = encode(value);
  if (result === undefined) throw new TypeError('Expected a JSON value.');
  return result;
}

export async function sha256Hex(canonical: string): Promise<string> {
  const bytes = new TextEncoder().encode(canonical);
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
