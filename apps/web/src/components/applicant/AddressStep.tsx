import { useMemo, type ReactNode } from 'react';
import { COUNTRY_CODES, countryCode } from '@openkyc/core/browser';

export interface HomeAddress {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

export const EMPTY_ADDRESS: HomeAddress = {
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
};

/** The address step's place in the flow: before the documents, which it is compared with. */
export const ADDRESS_STEP = {
  id: 's-home-address',
  kind: 'home_address',
  label: 'Your home address',
  enabled: true,
  required: true,
  interactive: true,
} as const;

export const ADDRESS_COPY = {
  title: 'Your home address',
  lead: 'Where you live now. It is checked against your proof of address and official records.',
  short: 'Home address',
};

/** Enough to check: a street, a town and a country. */
export const addressComplete = (a: HomeAddress) =>
  a.line1.trim() !== '' && a.city.trim() !== '' && a.country !== '';

/** An address already saved on the case, read back into the form. */
export function savedAddress(profile: Record<string, unknown>): HomeAddress | null {
  const a = profile['address'];
  if (!a || typeof a !== 'object') return null;
  const text = (key: string) => {
    const v = (a as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : '';
  };
  return {
    line1: text('line1'),
    line2: text('line2'),
    city: text('city'),
    region: text('region'),
    postalCode: text('postalCode'),
    country: countryCode(text('country')) ?? '',
  };
}

/** The country to suggest: the one the business named for the person, if any. */
export function suggestedCountry(profile: Record<string, unknown>): string {
  for (const key of ['idCountry', 'nationality']) {
    const value = profile[key];
    const code = typeof value === 'string' ? countryCode(value) : undefined;
    if (code && COUNTRY_CODES.includes(code)) return code;
  }
  return '';
}

const FIELD = 'mt-1 w-full rounded-xl border border-border bg-white px-3 py-2.5 text-[14px] text-ink-950';

function Field(props: { id: string; label: string; optional?: boolean; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={props.id} className="text-[12.5px] font-medium text-ink-700">
        {props.label}
        {props.optional && <span className="font-normal text-ink-500"> (optional)</span>}
      </label>
      {props.children}
    </div>
  );
}

/** The person's home address, asked only when the business did not send it. */
export function AddressStep({
  value,
  onChange,
  saved,
  business,
}: {
  value: HomeAddress;
  onChange: (next: HomeAddress) => void;
  /** Already saved: it is kept as given, so it is shown and not edited. */
  saved: boolean;
  business: string;
}) {
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames(['en-GB'], { type: 'region' });
    return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, []);
  const set = (patch: Partial<HomeAddress>) => onChange({ ...value, ...patch });

  return (
    <fieldset className="min-w-0 space-y-3.5" disabled={saved} data-testid="step-home-address">
      {saved && (
        <p
          className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[12.5px] text-ink-700"
          data-testid="address-saved"
        >
          Saved. To change it, ask {business}.
        </p>
      )}
      <Field id="address-line1" label="Street address">
        <input
          id="address-line1"
          value={value.line1}
          onChange={(e) => set({ line1: e.target.value })}
          autoComplete="address-line1"
          data-testid="address-line1"
          className={FIELD}
        />
      </Field>
      <Field id="address-line2" label="Apartment, unit or building" optional>
        <input
          id="address-line2"
          value={value.line2}
          onChange={(e) => set({ line2: e.target.value })}
          autoComplete="address-line2"
          data-testid="address-line2"
          className={FIELD}
        />
      </Field>
      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2.5">
        <Field id="address-city" label="Town or city">
          <input
            id="address-city"
            value={value.city}
            onChange={(e) => set({ city: e.target.value })}
            autoComplete="address-level2"
            data-testid="address-city"
            className={FIELD}
          />
        </Field>
        <Field id="address-postal-code" label="Postal code">
          <input
            id="address-postal-code"
            value={value.postalCode}
            onChange={(e) => set({ postalCode: e.target.value })}
            autoComplete="postal-code"
            data-testid="address-postal-code"
            className={`${FIELD} uppercase`}
          />
        </Field>
      </div>
      <Field id="address-region" label="Province, state or county" optional>
        <input
          id="address-region"
          value={value.region}
          onChange={(e) => set({ region: e.target.value })}
          autoComplete="address-level1"
          data-testid="address-region"
          className={FIELD}
        />
      </Field>
      <Field id="address-country" label="Country">
        <select
          id="address-country"
          value={value.country}
          onChange={(e) => set({ country: e.target.value })}
          autoComplete="country"
          data-testid="address-country"
          className={FIELD}
        >
          <option value="" disabled>
            Choose your country
          </option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
    </fieldset>
  );
}
