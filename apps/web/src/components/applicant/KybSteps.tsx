import { AlertCircle, Building2, CheckCircle2, FileText, Info, Loader2, Lock, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { plural } from '../../lib/text.ts';
import { DocumentCapture, type CaptureEvents } from './DocumentCapture.tsx';
import { CONTROL, CountryOptions, describedBy, Field, useCountries } from './fields.tsx';
import type { Company, CompanyField, RegistrySuggestion } from './use-company.ts';

/** A registry's own word for a company's standing, as a person would write it: "Active". */
function standing(status: string): string {
  const words = status.replaceAll('_', ' ').trim().toLowerCase();
  return words === '' || words === 'unknown' ? '' : words.charAt(0).toUpperCase() + words.slice(1);
}

/** A label, with a lock when the case already holds the detail and this form cannot change it. */
function labelOf(text: string, locked: boolean): ReactNode {
  if (!locked) return text;
  return (
    <span className="inline-flex items-center gap-1.5">
      {text}
      <Lock size={12} className="text-ink-500" aria-hidden />
      <span className="sr-only">(saved, cannot be changed here)</span>
    </span>
  );
}

function LookupResult({ company }: { company: Company }) {
  const { lookup } = company;
  if (lookup.state === 'idle' || lookup.state === 'busy') return null;
  if (lookup.state === 'failed') {
    return (
      <p
        role="alert"
        className="fade-in flex items-start gap-2 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[13px] leading-snug text-declined"
        data-testid="registry-lookup-problem"
      >
        <AlertCircle size={15} className="mt-px shrink-0" aria-hidden />
        <span>{lookup.message} You can also carry on without looking it up.</span>
      </p>
    );
  }
  const found = lookup.state === 'found' ? lookup.company : null;
  const status = found ? standing(found.status) : '';
  return (
    <p
      role="status"
      className={`fade-in flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[13px] leading-snug ${
        found ? 'bg-approved-soft text-ink-900' : 'bg-surface-2 text-ink-700'
      }`}
      data-testid="registry-lookup-result"
    >
      {found ? (
        <CheckCircle2 size={15} className="mt-px shrink-0 text-approved" aria-hidden />
      ) : (
        <Info size={15} className="mt-px shrink-0 text-ink-500" aria-hidden />
      )}
      {found ? (
        <span>
          Found in the registry: <strong className="font-semibold">{found.legalName}</strong>
          {status && ` · ${status}`}
        </span>
      ) : (
        <span>We couldn’t find the company in a registry. You can carry on and upload its certificate.</span>
      )}
    </p>
  );
}

export function CompanyDetailsStep({ company, business }: { company: Company; business: string }) {
  const countries = useCountries();
  const looking = company.lookup.state === 'busy';
  const countryName = (code: string) => countries.find((c) => c.code === code)?.name ?? code;
  const text = (
    key: CompanyField,
    id: string,
    testId: string,
    more: { autoComplete?: string; mono?: boolean },
  ) => (
    <input
      id={id}
      name={id}
      value={company.value(key)}
      readOnly={company.locked(key)}
      onChange={(e) => company.set(key, e.target.value)}
      autoComplete={more.autoComplete ?? 'off'}
      autoCapitalize={more.mono ? 'characters' : undefined}
      autoCorrect={more.mono ? 'off' : undefined}
      spellCheck={more.mono ? false : undefined}
      enterKeyHint="next"
      data-testid={testId}
      className={`${CONTROL} ${more.mono ? 'font-mono' : ''}`}
    />
  );

  return (
    <div className="space-y-4" data-testid="step-company-details">
      {company.anyLocked && (
        <p
          className="flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] leading-snug text-ink-700"
          data-testid="company-locked-note"
        >
          <Lock size={14} className="mt-px shrink-0 text-ink-500" aria-hidden />
          Details with a lock are saved. To change one, ask {business}.
        </p>
      )}
      <Field id="kyb-reg" label={labelOf('Company number', company.locked('registrationNumber'))}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {text('registrationNumber', 'kyb-reg', 'kyb-reg-input', { mono: true })}
          </div>
          <button
            type="button"
            onClick={() => void company.lookUp()}
            aria-disabled={looking || undefined}
            data-testid="applicant-registry-lookup"
            className="btn-press mt-1.5 flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-border-strong bg-white px-3.5 text-[14px] font-medium text-ink-900 hover:bg-ink-50 aria-disabled:opacity-60"
          >
            {looking ? (
              <Loader2 size={15} className="animate-spin" aria-hidden />
            ) : (
              <Search size={15} aria-hidden />
            )}
            {looking ? 'Looking…' : 'Look up'}
          </button>
        </div>
      </Field>
      <LookupResult company={company} />
      <Field id="kyb-name" label={labelOf('Legal name', company.locked('legalName'))}>
        {text('legalName', 'kyb-name', 'kyb-name-input', { autoComplete: 'organization' })}
      </Field>
      <Field id="kyb-country" label={labelOf('Country', company.locked('jurisdiction'))}>
        {company.locked('jurisdiction') ? (
          <input
            id="kyb-country"
            readOnly
            value={countryName(company.value('jurisdiction'))}
            data-testid="kyb-country-input"
            className={CONTROL}
          />
        ) : (
          <select
            id="kyb-country"
            name="kyb-country"
            value={company.value('jurisdiction')}
            onChange={(e) => company.set('jurisdiction', e.target.value)}
            data-testid="kyb-country-input"
            className={CONTROL}
          >
            <CountryOptions placeholder="Choose the country" />
          </select>
        )}
      </Field>
      <Field
        id="kyb-website"
        label={labelOf('Website', company.locked('website'))}
        optional={!company.locked('website')}
        error={company.websiteProblem}
      >
        <input
          id="kyb-website"
          name="kyb-website"
          type="text"
          inputMode="url"
          value={company.value('website')}
          readOnly={company.locked('website')}
          onChange={(e) => company.set('website', e.target.value)}
          placeholder="example.com"
          autoComplete="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          aria-invalid={company.websiteProblem ? true : undefined}
          aria-describedby={describedBy('kyb-website', { error: company.websiteProblem })}
          data-testid="kyb-website-input"
          className={CONTROL}
        />
      </Field>
      <Field
        id="kyb-activity"
        label={labelOf('What the company does', company.locked('declaredActivity'))}
        optional={!company.locked('declaredActivity')}
      >
        <textarea
          id="kyb-activity"
          name="kyb-activity"
          data-testid="kyb-activity-input"
          rows={3}
          maxLength={1000}
          value={company.value('declaredActivity')}
          readOnly={company.locked('declaredActivity')}
          onChange={(e) => company.set('declaredActivity', e.target.value)}
          placeholder="Its main business, in a sentence"
          className={CONTROL}
        />
      </Field>
      {company.anyOpen && (
        <p className="body-pretty text-[12.5px] leading-relaxed text-ink-500" data-testid="company-save-note">
          Check these before you continue. Once saved, only {business} can change them.
        </p>
      )}
    </div>
  );
}

export function RegistryOwnershipStep({
  registryMatch,
  business,
}: {
  registryMatch: RegistrySuggestion | null;
  business: string;
}) {
  const owners = registryMatch?.owners ?? [];
  return (
    <div className="space-y-3" data-testid="step-ownership">
      {registryMatch && owners.length > 0 ? (
        <>
          <p className="body-pretty text-[13.5px] leading-relaxed text-ink-700">
            The registry lists {plural(owners.length, 'owner', 'owners')} for{' '}
            <strong className="font-semibold text-ink-950">{registryMatch.legalName}</strong>.
          </p>
          <ul className="space-y-2">
            {owners.map((o) => (
              <li
                key={o.name}
                className="flex min-h-11 items-center gap-2.5 rounded-xl border border-border px-3.5 py-2.5 text-[14px]"
              >
                <CheckCircle2 size={16} className="shrink-0 text-brand" aria-hidden />
                <span className="min-w-0 font-medium break-words text-ink-900">{o.name}</span>
                {o.ownershipPercent !== undefined && (
                  <span className="tabular ml-auto shrink-0 font-mono text-[13px] text-ink-600">
                    {o.ownershipPercent}%
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="body-pretty text-[12.5px] leading-relaxed text-ink-500">
            There is nothing to change on this step. If the list is out of date, tell {business}.
          </p>
        </>
      ) : (
        <div className="flex items-start gap-3 rounded-2xl bg-surface-2 px-4 py-4 text-[13.5px] leading-relaxed text-ink-700">
          <Building2 size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden />
          <p className="body-pretty">
            {registryMatch
              ? `The registry lists no owners for ${registryMatch.legalName}. `
              : 'We look the company’s owners up in official registries after you submit. '}
            There is nothing to add on this step.
          </p>
        </div>
      )}
    </div>
  );
}

export function CorporateDocumentsStep(props: { token: string; uploaded: boolean } & CaptureEvents) {
  return (
    <div data-testid="step-corp-docs">
      <DocumentCapture
        token={props.token}
        slot="corporate_document"
        title="Certificate of incorporation"
        description="The certificate from the company registry, as a PDF or a clear photo."
        illustration={<FileText size={40} strokeWidth={1.25} className="text-ink-500" aria-hidden />}
        acceptPdf
        alreadyUploaded={props.uploaded}
        onUploaded={props.onUploaded}
        onClosed={props.onClosed}
      />
    </div>
  );
}
