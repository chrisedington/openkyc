/**
 * A short id no other item has, such as `q_3fa91c07`. Made from random bytes rather than the clock,
 * so two items added in the same moment never share one.
 */
export function freshId(prefix: string, taken: ReadonlySet<string>): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    const id = `${prefix}${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    if (!taken.has(id)) return id;
  }
}
