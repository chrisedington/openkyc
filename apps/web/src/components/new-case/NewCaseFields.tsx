import { AlertCircle } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { COUNTRY_CODE_HINT, countryCode } from '@openkyc/core/browser';
import { countryName } from '../case/device-place.ts';

const INPUT =
  'mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-[13.5px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-ink-300 focus:border-ink-400 aria-invalid:border-declined';
// A code is typed in capitals and read in a fixed-width face; the example in an empty box is not.
const CODE_INPUT = `${INPUT} font-mono uppercase placeholder:font-sans placeholder:normal-case`;

export interface PersonForm {
  fullName: string;
  email: string;
  nationality: string;
}

export interface BusinessForm {
  legalName: string;
  registrationNumber: string;
  jurisdiction: string;
  website: string;
  declaredActivity: string;
}

/** What is wrong with a country box as it stands, or nothing. An empty box is the form's to judge. */
export const countryProblem = (value: string): string | undefined =>
  value.trim() !== '' && !countryCode(value) ? COUNTRY_CODE_HINT : undefined;

/**
 * A labelled box. Its id is also its test id; a hint and a problem sit under it and are read out
 * with it.
 */
function Field({
  id,
  label,
  optional,
  hint,
  error,
  className = INPUT,
  ...input
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  const described = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor={id} className="block text-[12px] font-medium text-ink-700">
        {label}
        {optional && <span className="font-normal text-ink-500"> (optional)</span>}
      </label>
      <input
        id={id}
        data-testid={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        className={className}
        {...input}
      />
      {error && (
        <p
          id={`${id}-error`}
          data-testid={`${id}-error`}
          className="fade-in mt-1 flex items-start gap-1 text-[12px] text-declined"
        >
          <AlertCircle size={13} className="mt-px shrink-0" aria-hidden />
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} data-testid={`${id}-hint`} className="mt-1 text-[11.5px] text-ink-500">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A country, by its code as everywhere else in the console. A code that names one shows its name. */
function CountryField({
  value,
  hint,
  ...field
}: {
  id: string;
  label: string;
  optional?: boolean;
  value: string;
  hint?: string;
  error?: string;
  required?: boolean;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  const code = countryCode(value);
  const name = code ? countryName(code) : undefined;
  return (
    <Field
      {...field}
      value={value}
      onChange={(e) => field.onChange(e.target.value)}
      placeholder="GB or GBR"
      autoCapitalize="characters"
      autoComplete="off"
      spellCheck={false}
      className={CODE_INPUT}
      hint={
        name && name !== code ? (
          <>
            <span className="font-medium text-ink-700">{name}.</span> {hint}
          </>
        ) : (
          hint
        )
      }
    />
  );
}

export function PersonFields({
  form,
  errors,
  onChange,
}: {
  form: PersonForm;
  errors: Partial<Record<keyof PersonForm, string>>;
  onChange: (patch: Partial<PersonForm>) => void;
}) {
  return (
    <>
      <Field
        id="new-case-person-name"
        label="Full name"
        required
        value={form.fullName}
        onChange={(e) => onChange({ fullName: e.target.value })}
        placeholder="Anna Maria Eriksson"
        autoComplete="off"
        maxLength={200}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id="new-case-person-email"
          label="Email"
          optional
          type="email"
          value={form.email}
          onChange={(e) => onChange({ email: e.target.value })}
          placeholder="anna@example.com"
          autoComplete="off"
        />
        <CountryField
          id="new-case-person-nationality"
          label="Nationality"
          optional
          value={form.nationality}
          onChange={(nationality) => onChange({ nationality })}
          maxLength={3}
          error={errors.nationality}
          hint="Checked against their passport. Leave empty if you are not sure."
        />
      </div>
    </>
  );
}

export function BusinessFields({
  form,
  errors,
  onChange,
}: {
  form: BusinessForm;
  errors: Partial<Record<keyof BusinessForm, string>>;
  onChange: (patch: Partial<BusinessForm>) => void;
}) {
  return (
    <>
      <Field
        id="new-case-business-name"
        label="Legal company name"
        required
        value={form.legalName}
        onChange={(e) => onChange({ legalName: e.target.value })}
        placeholder="Kestrelmoor Trading Ltd"
        autoComplete="off"
        maxLength={240}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id="new-case-business-reg"
          label="Company number"
          optional
          value={form.registrationNumber}
          onChange={(e) => onChange({ registrationNumber: e.target.value })}
          placeholder="99481736"
          autoComplete="off"
          spellCheck={false}
          maxLength={80}
          className={`${INPUT} font-mono placeholder:font-sans`}
        />
        <CountryField
          id="new-case-business-jurisdiction"
          label="Country of registration"
          required
          value={form.jurisdiction}
          onChange={(jurisdiction) => onChange({ jurisdiction })}
          maxLength={12}
          error={errors.jurisdiction}
          hint="Where the company is registered."
        />
      </div>
      <Field
        id="new-case-business-website"
        label="Website"
        optional
        type="url"
        value={form.website}
        onChange={(e) => onChange({ website: e.target.value })}
        placeholder="https://kestrelmoor.example.com"
        autoComplete="off"
      />
      <Field
        id="new-case-business-activity"
        label="What the business does"
        optional
        value={form.declaredActivity}
        onChange={(e) => onChange({ declaredActivity: e.target.value })}
        placeholder="Wholesale logistics across the UK and EU"
        autoComplete="off"
        maxLength={1000}
      />
    </>
  );
}
