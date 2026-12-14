import { Building2, CheckCircle2, FileUp, Search } from 'lucide-react';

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
    <div className="space-y-3" data-testid="step-company-details">
      <div className="flex gap-2">
        <input
          value={props.companyReg}
          onChange={(e) => props.onChange({ companyReg: e.target.value })}
          placeholder="Company number (e.g. 99481736)"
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
      <input
        value={props.companyName}
        onChange={(e) => props.onChange({ companyName: e.target.value })}
        placeholder="Legal company name"
        data-testid="kyb-name-input"
        className="w-full rounded-xl border border-border px-3 py-2 text-[13px]"
      />
      <div className="grid grid-cols-2 gap-2">
        <input
          value={props.companyJurisdiction}
          onChange={(e) => props.onChange({ companyJurisdiction: e.target.value })}
          placeholder="Country (GB)"
          className="rounded-xl border border-border px-3 py-2 font-mono text-[13px] uppercase"
        />
        <input
          value={props.companyWebsite}
          onChange={(e) => props.onChange({ companyWebsite: e.target.value })}
          placeholder="https://example.com"
          className="rounded-xl border border-border px-3 py-2 text-[13px]"
        />
      </div>
      <textarea
        rows={2}
        value={props.companyActivity}
        onChange={(e) => props.onChange({ companyActivity: e.target.value })}
        placeholder="Describe your primary business activity"
        className="w-full rounded-xl border border-border p-2.5 text-[13px]"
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

export function CorporateDocumentsStep({
  busy,
  uploaded,
  onUpload,
}: {
  busy: boolean;
  uploaded: boolean;
  onUpload: () => void;
}) {
  return (
    <div className="space-y-3" data-testid="step-corp-docs">
      <button
        type="button"
        disabled={busy}
        data-testid="upload-corp-doc-button"
        onClick={onUpload}
        className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-ink-50 py-4 text-[13px] font-medium text-ink-800"
      >
        {uploaded ? <CheckCircle2 size={16} className="text-approved" /> : <FileUp size={16} />}
        {uploaded ? 'Certificate uploaded' : 'Upload certificate of incorporation'}
      </button>
    </div>
  );
}
