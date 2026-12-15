import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { z } from 'zod';

// Paging newest first by (a timestamp, an id). A page costs the same however deep it is, and rows
// added while someone pages do not shift what they see.

// The cursor carries Postgres's own timestamp text: a JavaScript Date drops the microseconds,
// and comparing against a rounded time would skip or repeat rows.
const CursorSchema = z.tuple([z.string().max(40), z.string().max(80)]);

export const encodeCursor = (at: string, id: string) =>
  Buffer.from(JSON.stringify([at, id])).toString('base64url');

/** The position a cursor names, or null when it is not one this server wrote. */
export function decodeCursor(cursor: string): [string, string] | null {
  try {
    const parsed = CursorSchema.safeParse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    return parsed.success && !Number.isNaN(Date.parse(parsed.data[0])) ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A timestamp column as the exact text a cursor keeps. */
export const timestampText = (column: AnyColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Rows after a cursor's position, for an order of (at desc, id desc). */
export const after = (at: AnyColumn, id: AnyColumn, cursor: [string, string]): SQL =>
  sql`(${at}, ${id}) < (${cursor[0]}::timestamptz, ${cursor[1]})`;

/** `%` and `_` in a search are letters, not wildcards. */
export const containing = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

/** The answer to a cursor this server did not write. */
export const INVALID_CURSOR = { error: 'invalid_cursor', message: 'Start again without a cursor.' } as const;
