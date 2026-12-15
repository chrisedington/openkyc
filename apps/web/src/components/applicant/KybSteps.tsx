import { Building2, CheckCircle2, FileText, Search } from 'lucide-react';
import { DocumentCapture } from './DocumentCapture.tsx';

export interface RegistrySuggestion {
  legalName: string;
  status: string;
  owners: Array<{ name: string; ownershipPercent?: number; kind: string }>;
}

export function CompanyDetailsStep(props: {
  companyName: string;
  companyReg: string;
  companyJurisdiction: string;
  companyWebsite: string;
  companyActivity: string;
  onChange: (
    patch: Partial<{
      companyName: string;
      companyReg: string;
      companyJurisdiction: string;
      companyWebsite: string;
      companyActivity: string;
    }>,
  ) => void;
  onLookup: () => void;
}) {
  return (
    <div className="space-y-3.5" data-testid="step-company-details">
      <FieldLabel htmlFor="kyb-reg">Company number</FieldLabel>
      <div className="-mt-2.5 flex gap-2">
        <input
          id="kyb-reg"
          value={props.companyReg}
          onChange={(e) => props.onChange({ companyReg: e.target.value })}
          placeholder="e.g. 99481736"
          data-testid="kyb-reg-input"
          className="flex-1 rounded-xl border border-border px-3 py-2 font-mono text-[13px]"
        />
        <button
          type="button"
          onClick={props.onLookup}
          data-testid="applicant-registry-lookup"
          className="btn-press flex items-center gap-1 rounded-xl border border-border bg-white px-3 py-2 text-[12.5px] font-medium text-brand hover:bg-brand-soft"
        >
          <Search size={13} /> Lookup
        </button>
      </div>
      <FieldLabel htmlFor="kyb-name">Legal name</FieldLabel>
      <input
        id="kyb-name"
        value={props.companyName}
        onChange={(e) => props.onChange({ companyName: e.target.value })}
        placeholder="As it appears on the register"
        data-testid="kyb-name-input"
        className="-mt-2.5 w-full rounded-xl border border-border px-3 py-2 text-[13px]"
      />
      <div className="grid grid-cols-2 gap-2">
        <div>
          <FieldLabel htmlFor="kyb-country">Country</FieldLabel>
          <input
            id="kyb-country"
            value={props.companyJurisdiction}
            onChange={(e) => props.onChange({ companyJurisdiction: e.target.value })}
            placeholder="GB"
            autoComplete="country"
            data-testid="kyb-country-input"
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 font-mono text-[13px] uppercase"
          />
        </div>
        <div>
          <FieldLabel htmlFor="kyb-website">Website</FieldLabel>
          <input
            id="kyb-website"
            type="url"
            value={props.companyWebsite}
            onChange={(e) => props.onChange({ companyWebsite: e.target.value })}
            placeholder="https://example.com"
            autoComplete="url"
            data-testid="kyb-website-input"
            className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-[13px]"
          />
        </div>
      </div>
      <FieldLabel htmlFor="kyb-activity">What the company does</FieldLabel>
      <textarea
        id="kyb-activity"
        data-testid="kyb-activity-input"
        rows={2}
        value={props.companyActivity}
        onChange={(e) => props.onChange({ companyActivity: e.target.value })}
        placeholder="Its main business, in a sentence"
        className="-mt-2.5 w-full rounded-xl border border-border p-2.5 text-[13px]"
      />
    </div>
  );
}

export function RegistryOwnershipStep({ registryMatch }: { registryMatch: RegistrySuggestion | null }) {
  return (
    <div className="space-y-2.5" data-testid="step-ownership">
      {registryMatch ? (
        <>
          <p className="text-[12.5px] text-ink-600">
            We found {registryMatch.owners.length} owner(s) for <strong>{registryMatch.legalName}</strong> in
            the registry:
          </p>
          {registryMatch.owners.map((o) => (
            <div
              key={o.name}
              className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5"
            >
              <CheckCircle2 size={15} className="text-brand" />
              <span className="font-medium text-ink-900">{o.name}</span>
              <span className="ml-auto font-mono text-[12px] text-ink-500 tabular">
                {o.ownershipPercent ?? '—'}%
              </span>
            </div>
          ))}
        </>
      ) : (
        <div className="rounded-xl border border-border bg-ink-50 p-4 text-[12.5px] text-ink-600">
          <Building2 size={16} className="mb-1 text-brand" />
          Our KYB agent will automatically query official registries and trace holding companies when you
          submit.
        </div>
      )}
    </div>
  );
}

export function CorporateDocumentsStep(props: { token: string; uploaded: boolean; onUploaded: () => void }) {
  return (
    <div data-testid="step-corp-docs">
      <DocumentCapture
        token={props.token}
        slot="corporate_document"
        title="Certificate of incorporation"
        description="The certificate from the company registry, as a PDF or a clear photo."
        illustration={<FileText size={40} strokeWidth={1.25} className="text-ink-500" />}
        acceptPdf
        alreadyUploaded={props.uploaded}
        onUploaded={props.onUploaded}
      />
    </div>
  );
}

function FieldLabel(props: { htmlFor: string; children: string }) {
  return (
    <label htmlFor={props.htmlFor} className="block text-[12.5px] font-medium text-ink-800">
      {props.children}
    </label>
  );
}
