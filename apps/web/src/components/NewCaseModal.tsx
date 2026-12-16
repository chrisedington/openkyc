import { Building2, UserRound, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useState, type FormEvent } from 'react';
import type { CheckReadiness } from '@openkyc/core/browser';
import { apiFetch, ApiError } from '../lib/api.ts';
import { CreatedLink, type CreatedCase } from './new-case/CreatedLink.tsx';
import { SetupWarning } from './new-case/SetupWarning.tsx';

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
  const [subjectType, setSubjectType] = useState<'person' | 'business'>('person');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  // Facts about the subject start empty: a guess here would be checked against their documents,
  // and the applicant cannot change what the business gave.
  const [nationality, setNationality] = useState('');
  const [legalName, setLegalName] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('');
  const [website, setWebsite] = useState('');
  const [declaredActivity, setDeclaredActivity] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [createdResult, setCreatedResult] = useState<CreatedCase | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreateErr('');
    setCreating(true);
    try {
      const payload =
        subjectType === 'person'
          ? {
              subjectType,
              person: {
                fullName: fullName.trim(),
                email: email.trim() || undefined,
                nationality: nationality.trim().toUpperCase() || undefined,
              },
            }
          : {
              subjectType,
              business: {
                legalName: legalName.trim(),
                registrationNumber: regNumber.trim() || undefined,
                jurisdiction: jurisdiction.trim().toUpperCase(),
                website: website.trim() || undefined,
                declaredActivity: declaredActivity.trim() || undefined,
              },
            };

      const res = await apiFetch<{ id: string; referenceCode: string; applicantUrl: string }>(
        '/api/v1/cases',
        { method: 'POST', body: JSON.stringify(payload) },
      );
      const qrDataUrl = await QRCode.toDataURL(res.applicantUrl, { width: 180, margin: 1 });
      setCreatedResult({ ...res, qrDataUrl });
      onCreated();
    } catch (err) {
      setCreateErr(err instanceof ApiError ? err.message : 'Unable to create verification case.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/35 p-4 backdrop-blur-[2px]"
      data-testid="new-case-modal"
    >
      <div className="surface-float w-full max-w-lg p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold text-ink-950">
            {createdResult ? 'Verification link ready' : 'Start a new verification'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            data-testid="close-new-case-modal"
            className="rounded-lg p-1 text-ink-500 hover:bg-ink-100 hover:text-ink-700"
          >
            <X size={16} />
          </button>
        </div>

        {createdResult ? (
          <CreatedLink created={createdResult} onClose={onClose} />
        ) : (
          <form onSubmit={handleCreate} className="mt-5 space-y-4">
            {createErr && (
              <div className="rounded-lg bg-declined-soft px-3 py-2 text-[13px] text-declined">
                {createErr}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="choose-kyc"
                onClick={() => setSubjectType('person')}
                className={`flex items-center gap-2.5 rounded-xl border p-3 text-left ${
                  subjectType === 'person' ? 'border-brand bg-brand-soft/50' : 'border-border hover:bg-ink-50'
                }`}
              >
                <UserRound size={18} className={subjectType === 'person' ? 'text-brand' : 'text-ink-500'} />
                <div>
                  <p className="font-medium text-ink-950">Individual (KYC)</p>
                  <p className="text-[11.5px] text-ink-500">ID, selfie, PoA, AML</p>
                </div>
              </button>
              <button
                type="button"
                data-testid="choose-kyb"
                onClick={() => setSubjectType('business')}
                className={`flex items-center gap-2.5 rounded-xl border p-3 text-left ${
                  subjectType === 'business'
                    ? 'border-brand bg-brand-soft/50'
                    : 'border-border hover:bg-ink-50'
                }`}
              >
                <Building2 size={18} className={subjectType === 'business' ? 'text-brand' : 'text-ink-500'} />
                <div>
                  <p className="font-medium text-ink-950">Business (KYB)</p>
                  <p className="text-[11.5px] text-ink-500">Registry, UBOs, docs</p>
                </div>
              </button>
            </div>

            <SetupWarning readiness={readiness} subjectType={subjectType} canManage={canManage} />

            {subjectType === 'person' ? (
              <>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700">Full name</label>
                  <input
                    data-testid="new-case-person-name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Anna Maria Eriksson"
                    className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13.5px]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-ink-700">Email (optional)</label>
                    <input
                      data-testid="new-case-person-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="anna@example.com"
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13.5px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-case-person-nationality"
                      className="block text-[12px] font-medium text-ink-700"
                    >
                      Nationality (optional)
                    </label>
                    <input
                      id="new-case-person-nationality"
                      data-testid="new-case-person-nationality"
                      value={nationality}
                      onChange={(e) => setNationality(e.target.value)}
                      placeholder="GB or GBR"
                      maxLength={3}
                      aria-describedby="new-case-person-nationality-hint"
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-mono text-[13px] uppercase placeholder:normal-case"
                    />
                    <p
                      id="new-case-person-nationality-hint"
                      data-testid="new-case-person-nationality-hint"
                      className="mt-1 text-[11.5px] text-ink-500"
                    >
                      Checked against their passport. Leave empty if you are not sure.
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700">Legal company name</label>
                  <input
                    data-testid="new-case-business-name"
                    required
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder="Kestrelmoor Trading Ltd"
                    className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13.5px]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-medium text-ink-700">Registration number</label>
                    <input
                      data-testid="new-case-business-reg"
                      value={regNumber}
                      onChange={(e) => setRegNumber(e.target.value)}
                      placeholder="99481736"
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-mono text-[13px]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-case-business-jurisdiction"
                      className="block text-[12px] font-medium text-ink-700"
                    >
                      Jurisdiction
                    </label>
                    <input
                      id="new-case-business-jurisdiction"
                      data-testid="new-case-business-jurisdiction"
                      required
                      value={jurisdiction}
                      onChange={(e) => setJurisdiction(e.target.value)}
                      placeholder="GB"
                      maxLength={6}
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-mono text-[13px] uppercase placeholder:normal-case"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700">Website (optional)</label>
                  <input
                    type="url"
                    data-testid="new-case-business-website"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://kestrelmoor.example.com"
                    className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13.5px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700">
                    Declared business activity
                  </label>
                  <input
                    data-testid="new-case-business-activity"
                    value={declaredActivity}
                    onChange={(e) => setDeclaredActivity(e.target.value)}
                    placeholder="Wholesale B2B logistics across UK and EU"
                    className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-[13.5px]"
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                data-testid="cancel-new-case-button"
                className="rounded-xl border border-border px-4 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                data-testid="submit-new-case-button"
                className="btn-press rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
              >
                {creating ? 'Creating…' : 'Create & get link'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
