import { AlertCircle, Building2, Check, Loader2, UserRound, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import type { CheckReadiness } from '@openkyc/core/browser';
import { apiFetch, ApiError } from '../lib/api.ts';
import { Dialog } from './Dialog.tsx';
import { CreatedLink, type CreatedCase } from './new-case/CreatedLink.tsx';
import {
  BusinessFields,
  countryProblem,
  PersonFields,
  type BusinessForm,
  type PersonForm,
} from './new-case/NewCaseFields.tsx';
import { SetupWarning } from './new-case/SetupWarning.tsx';

type SubjectType = 'person' | 'business';

const KINDS = [
  {
    type: 'person',
    testId: 'choose-kyc',
    Icon: UserRound,
    title: 'A person (KYC)',
    about: 'Identity document, selfie, address and screening',
    firstField: 'new-case-person-name',
  },
  {
    type: 'business',
    testId: 'choose-kyb',
    Icon: Building2,
    title: 'A business (KYB)',
    about: 'Company register, owners, documents and screening',
    firstField: 'new-case-business-name',
  },
] as const;

const focusField = (id: string) => document.getElementById(id)?.focus();

export function NewCaseModal({
  onClose,
  onCreated,
  readiness,
  canManage,
}: {
  onClose: () => void;
  onCreated: () => void;
  /** What each check uses, to warn of the ones that will go to a person. Null while it loads. */
  readiness: readonly CheckReadiness[] | null;
  canManage: boolean;
}) {
  const [subjectType, setSubjectType] = useState<SubjectType>('person');
  // Facts about the subject start empty: a guess here would be checked against their documents,
  // and the applicant cannot change what the business gave.
  const [person, setPerson] = useState<PersonForm>({ fullName: '', email: '', nationality: '' });
  const [business, setBusiness] = useState<BusinessForm>({
    legalName: '',
    registrationNumber: '',
    jurisdiction: '',
    website: '',
    declaredActivity: '',
  });
  // Country codes are checked when the form is sent, and again as the box is corrected.
  const [checked, setChecked] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [created, setCreated] = useState<CreatedCase | null>(null);
  // The link is shown once. Until it has been copied or opened, only a button closes the dialog.
  const [linkTaken, setLinkTaken] = useState(false);

  // The dialog opens with the cursor in the first box. This runs after the dialog has opened itself.
  useEffect(() => focusField(KINDS[0].firstField), []);

  const nationalityProblem = countryProblem(person.nationality);
  const jurisdictionProblem = countryProblem(business.jurisdiction);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setChecked(true);
    if (subjectType === 'person' ? nationalityProblem : jurisdictionProblem) {
      focusField(subjectType === 'person' ? 'new-case-person-nationality' : 'new-case-business-jurisdiction');
      return;
    }
    setCreateErr('');
    setCreating(true);
    const payload =
      subjectType === 'person'
        ? {
            subjectType,
            person: {
              fullName: person.fullName.trim(),
              email: person.email.trim() || undefined,
              nationality: person.nationality.trim().toUpperCase() || undefined,
            },
          }
        : {
            subjectType,
            business: {
              legalName: business.legalName.trim(),
              registrationNumber: business.registrationNumber.trim() || undefined,
              jurisdiction: business.jurisdiction.trim().toUpperCase(),
              website: business.website.trim() || undefined,
              declaredActivity: business.declaredActivity.trim() || undefined,
            },
          };
    try {
      const res = await apiFetch<{ id: string; referenceCode: string; applicantUrl: string }>(
        '/api/v1/cases',
        { method: 'POST', body: JSON.stringify(payload) },
      );
      // The case exists from here on. A QR code that cannot be drawn is not a failure to create it:
      // saying so would have the reviewer create it twice.
      const qrDataUrl = await QRCode.toDataURL(res.applicantUrl, { width: 180, margin: 1 }).catch(() => null);
      setCreated({ ...res, qrDataUrl });
      onCreated();
    } catch (err) {
      setCreateErr(
        err instanceof ApiError
          ? err.message
          : 'The verification was not created. Check the connection and try again.',
      );
    } finally {
      setCreating(false);
    }
  };

  // Escape and a press outside close the form, but never a request on its way, and never a link
  // nobody has taken yet: it cannot be shown again.
  const dismiss = () => {
    if (creating || (created && !linkTaken)) return;
    onClose();
  };

  return (
    <Dialog labelledBy="new-case-title" testId="new-case-modal" onClose={dismiss}>
      <div className="surface-float max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 id="new-case-title" className="text-[17px] font-semibold text-ink-950">
            {created ? 'Verification link ready' : 'Start a new verification'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={creating}
            aria-label="Close"
            data-testid="close-new-case-modal"
            className="btn-press -mt-1 -mr-1 rounded-lg p-1.5 text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-700 disabled:opacity-50"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {created ? (
          <CreatedLink created={created} onTaken={() => setLinkTaken(true)} onClose={onClose} />
        ) : (
          <form onSubmit={handleCreate} className="mt-5 space-y-4" aria-busy={creating}>
            <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Who is being verified">
              {KINDS.map(({ type, testId, Icon, title, about }) => {
                const chosen = subjectType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    data-testid={testId}
                    aria-pressed={chosen}
                    onClick={() => setSubjectType(type)}
                    className={`btn-press flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors ${
                      chosen ? 'border-brand bg-brand-soft/50' : 'border-border bg-white hover:bg-ink-50'
                    }`}
                  >
                    <Icon
                      size={18}
                      className={`mt-0.5 shrink-0 ${chosen ? 'text-brand' : 'text-ink-500'}`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-ink-950">{title}</span>
                      <span className="block text-[11.5px] text-ink-500">{about}</span>
                    </span>
                    <Check
                      size={15}
                      strokeWidth={2.5}
                      className={`mt-0.5 shrink-0 text-brand ${chosen ? '' : 'invisible'}`}
                      aria-hidden
                    />
                  </button>
                );
              })}
            </div>

            <SetupWarning readiness={readiness} subjectType={subjectType} canManage={canManage} />

            {subjectType === 'person' ? (
              <PersonFields
                form={person}
                errors={checked ? { nationality: nationalityProblem } : {}}
                onChange={(patch) => setPerson((prev) => ({ ...prev, ...patch }))}
              />
            ) : (
              <BusinessFields
                form={business}
                errors={checked ? { jurisdiction: jurisdictionProblem } : {}}
                onChange={(patch) => setBusiness((prev) => ({ ...prev, ...patch }))}
              />
            )}

            {createErr && (
              <p
                role="alert"
                data-testid="new-case-error"
                className="fade-in flex items-start gap-2 rounded-lg bg-declined-soft px-3 py-2 text-[13px] text-declined"
              >
                <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                {createErr}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
              <p className="text-[12px] text-ink-500">You get a link to send. Nothing is sent for you.</p>
              <div className="ml-auto flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={creating}
                  data-testid="cancel-new-case-button"
                  className="btn-press rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  aria-busy={creating}
                  data-testid="submit-new-case-button"
                  className="btn-press inline-flex items-center gap-1.5 rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 disabled:opacity-60"
                >
                  {creating && <Loader2 size={13} className="animate-spin" aria-hidden />}
                  {creating ? 'Creating…' : 'Create and get the link'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
