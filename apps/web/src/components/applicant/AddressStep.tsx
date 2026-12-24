import { COUNTRY_CODES, countryCode } from '@openkyc/core/browser';
import { Lock } from 'lucide-react';
import { CONTROL, CountryOptions, describedBy, Field } from './fields.tsx';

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

/** What is still missing before the address can be checked: a street, a town and a country. */
export function addressProblems(a: HomeAddress): Partial<Record<keyof HomeAddress, string>> {
  return {
    ...(a.line1.trim() === '' && { line1: 'Enter your street address.' }),
    ...(a.city.trim() === '' && { city: 'Enter your town or city.' }),
    ...(a.country === '' && { country: 'Choose your country.' }),
  };
}

export const addressComplete = (a: HomeAddress) => Object.keys(addressProblems(a)).length === 0;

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

/** The person's home address, asked only when the business did not send it. */
export function AddressStep({
  value,
  onChange,
  saved,
  business,
  showProblems,
}: {
  value: HomeAddress;
  onChange: (next: HomeAddress) => void;
  /** Already saved: it is kept as given, so it is shown and not edited. */
  saved: boolean;
  business: string;
  /** The person tried to go on: say what is missing. Before that an empty form is not a mistake. */
  showProblems: boolean;
}) {
  const set = (patch: Partial<HomeAddress>) => onChange({ ...value, ...patch });
  const problems = showProblems && !saved ? addressProblems(value) : {};
  const text = (
    key: Exclude<keyof HomeAddress, 'country'>,
    id: string,
    more: { autoComplete: string; autoCapitalize: 'words' | 'characters'; upper?: boolean },
  ) => (
    <input
      id={id}
      name={id}
      value={value[key]}
      onChange={(e) => set({ [key]: more.upper ? e.target.value.toUpperCase() : e.target.value })}
      autoComplete={more.autoComplete}
      autoCapitalize={more.autoCapitalize}
      enterKeyHint="next"
      aria-invalid={problems[key] ? true : undefined}
      aria-describedby={describedBy(id, { error: problems[key] })}
      data-testid={id}
      className={CONTROL}
    />
  );

  return (
    <fieldset className="min-w-0 space-y-4" disabled={saved} data-testid="step-home-address">
      {saved && (
        <p
          className="flex items-center gap-2 rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] text-ink-700"
          data-testid="address-saved"
        >
          <Lock size={14} className="shrink-0 text-ink-500" aria-hidden />
          Saved. To change it, ask {business}.
        </p>
      )}
      <Field id="address-line1" label="Street address" error={problems.line1}>
        {text('line1', 'address-line1', { autoComplete: 'address-line1', autoCapitalize: 'words' })}
      </Field>
      <Field id="address-line2" label="Apartment, unit or building" optional>
        {text('line2', 'address-line2', { autoComplete: 'address-line2', autoCapitalize: 'words' })}
      </Field>
      <Field id="address-city" label="Town or city" error={problems.city}>
        {text('city', 'address-city', { autoComplete: 'address-level2', autoCapitalize: 'words' })}
      </Field>
      <Field id="address-postal-code" label="Postal code" optional>
        {text('postalCode', 'address-postal-code', {
          autoComplete: 'postal-code',
          autoCapitalize: 'characters',
          upper: true,
        })}
      </Field>
      <Field id="address-region" label="Province, state or county" optional>
        {text('region', 'address-region', { autoComplete: 'address-level1', autoCapitalize: 'words' })}
      </Field>
      <Field id="address-country" label="Country" error={problems.country}>
        <select
          id="address-country"
          name="address-country"
          value={value.country}
          onChange={(e) => set({ country: e.target.value })}
          autoComplete="country"
          aria-invalid={problems.country ? true : undefined}
          aria-describedby={describedBy('address-country', { error: problems.country })}
          data-testid="address-country"
          className={CONTROL}
        >
          <CountryOptions placeholder="Choose your country" />
        </select>
      </Field>
    </fieldset>
  );
}
