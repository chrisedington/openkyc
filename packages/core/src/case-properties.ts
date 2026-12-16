import { isProductionAppUrl } from './web-address.ts';

/** A value of a case's metadata, as the API accepts it. */
export type MetadataValue = string | number | boolean | null;

/** How a property's value is shown. Worked out from the value, so integrations send plain JSON. */
export type PropertyView =
  | { kind: 'link'; href: string; host: string }
  | { kind: 'id'; text: string }
  | { kind: 'date'; iso: string; withTime: boolean }
  | { kind: 'number'; value: number }
  | { kind: 'yes_no'; value: boolean }
  | { kind: 'text'; text: string }
  | { kind: 'empty' };

/** The reference's id: metadata keys cannot contain `@`, so no key collides with it. */
export const REFERENCE_PROPERTY_ID = '@reference';

export interface CaseProperty {
  /** The metadata key, or `REFERENCE_PROPERTY_ID` for the business's reference. */
  id: string;
  label: string;
  view: PropertyView;
  /** What the copy button copies; null when there is nothing worth copying. */
  copy: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One token with a digit in it, such as acct_1001 or INV-2026-0042: someone's identifier. */
const IDENTIFIER = /^(?=[^\s]*\d)[A-Za-z0-9][A-Za-z0-9_.:#/-]{0,79}$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/** Words written in capitals in a label. */
const ACRONYMS = new Set(['id', 'ids', 'url', 'uri', 'uuid', 'api', 'vat', 'sku', 'ip', 'kyc', 'kyb', 'crm']);

/** A key as a person would write it: `merchantId` reads Merchant ID, `store_url` Store URL. */
export function labelFromKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  const label = words
    .map((word, i) => {
      if (ACRONYMS.has(word)) return word === 'ids' ? 'IDs' : word.toUpperCase();
      return i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    })
    .join(' ');
  // A key of only separators, such as `___`, keeps its own name rather than none.
  return label || key;
}

function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A link only when it is an address the API would accept as a return address, and has no login in it. */
function linkOf(value: string): PropertyView | null {
  if (!isProductionAppUrl(value)) return null;
  const url = new URL(value);
  if (url.username || url.password) return null;
  return { kind: 'link', href: url.href, host: url.host };
}

export function propertyView(value: MetadataValue): PropertyView {
  if (value === null) return { kind: 'empty' };
  if (typeof value === 'boolean') return { kind: 'yes_no', value };
  if (typeof value === 'number') return { kind: 'number', value };
  const text = value.trim();
  if (text === '') return { kind: 'empty' };
  const link = /^https?:\/\//i.test(text) ? linkOf(text) : null;
  if (link) return link;
  if (isCalendarDate(text)) return { kind: 'date', iso: text, withTime: false };
  if (DATE_TIME.test(text) && isCalendarDate(text.slice(0, 10)) && !Number.isNaN(Date.parse(text))) {
    return { kind: 'date', iso: text, withTime: true };
  }
  if (UUID.test(text) || IDENTIFIER.test(text)) return { kind: 'id', text };
  return { kind: 'text', text: value };
}

function copyOf(view: PropertyView, value: MetadataValue): string | null {
  if (view.kind === 'empty' || view.kind === 'yes_no') return null;
  return String(value).trim();
}

/**
 * A case's properties for the case page: the business's reference first, then its metadata by
 * label. The database does not keep the order keys were sent in, so they are sorted.
 */
export function caseProperties(
  metadata: Readonly<Record<string, MetadataValue>>,
  externalRef?: string | null,
): CaseProperty[] {
  const fromMetadata = Object.entries(metadata)
    .map(([key, value]): CaseProperty => {
      const view = propertyView(value);
      return { id: key, label: labelFromKey(key), view, copy: copyOf(view, value) };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  if (!externalRef) return fromMetadata;
  const view = propertyView(externalRef);
  return [
    { id: REFERENCE_PROPERTY_ID, label: 'Your reference', view, copy: externalRef.trim() },
    ...fromMetadata,
  ];
}
