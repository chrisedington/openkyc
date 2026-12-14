import { Building2, Check, Copy, ExternalLink, UserRound, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { apiFetch, ApiError } from '../lib/api.ts';

export function NewCaseModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [subjectType, setSubjectType] = useState<'person' | 'business'>('person');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [nationality, setNationality] = useState('GB');
  const [legalName, setLegalName] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [jurisdiction, setJurisdiction] = useState('GB');
  const [website, setWebsite] = useState('');
  const [declaredActivity, setDeclaredActivity] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [createdResult, setCreatedResult] = useState<{
    id: string;
    referenceCode: string;
    applicantUrl: string;
    qrDataUrl: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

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
            data-testid="close-new-case-modal"
            className="rounded-lg p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
          >
            <X size={16} />
          </button>
        </div>

        {createdResult ? (
          <div className="mt-5 space-y-4">
            <p className="text-[13px] text-ink-600">
              Share this hosted verification link or QR code with your applicant. The flow asks only what your
              workflow requires.
            </p>
            <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-ink-50/70 p-4">
              <img
                src={createdResult.qrDataUrl}
                alt="Applicant verification QR code"
                className="size-40 rounded-lg bg-white p-2 outline outline-1 outline-black/10"
              />
              <code
                data-testid="created-applicant-url"
                className="w-full truncate rounded-lg border border-border bg-white px-3 py-2 font-mono text-[12px] text-ink-800"
              >
                {createdResult.applicantUrl}
              </code>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="copy-applicant-url"
                onClick={() => {
                  navigator.clipboard.writeText(createdResult.applicantUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2 text-[13px] font-medium text-white"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <a
                href={createdResult.applicantUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="open-applicant-url"
                className="btn-press flex items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
              >
                Open flow <ExternalLink size={13} />
              </a>
              <Link
                to={`/cases/${createdResult.id}`}
                onClick={onClose}
                data-testid="open-created-case"
                className="btn-press flex items-center justify-center rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-brand hover:bg-brand-soft"
              >
                View case {createdResult.referenceCode}
              </Link>
            </div>
          </div>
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
                <UserRound size={18} className={subjectType === 'person' ? 'text-brand' : 'text-ink-400'} />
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
                <Building2 size={18} className={subjectType === 'business' ? 'text-brand' : 'text-ink-400'} />
                <div>
                  <p className="font-medium text-ink-950">Business (KYB)</p>
                  <p className="text-[11.5px] text-ink-500">Registry, UBOs, docs</p>
                </div>
              </button>
            </div>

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
                    <label className="block text-[12px] font-medium text-ink-700">Nationality</label>
                    <input
                      data-testid="new-case-person-nationality"
                      value={nationality}
                      onChange={(e) => setNationality(e.target.value)}
                      placeholder="GB or UTO"
                      maxLength={3}
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-mono text-[13px] uppercase"
                    />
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
                    <label className="block text-[12px] font-medium text-ink-700">Jurisdiction</label>
                    <input
                      data-testid="new-case-business-jurisdiction"
                      required
                      value={jurisdiction}
                      onChange={(e) => setJurisdiction(e.target.value)}
                      placeholder="GB"
                      maxLength={6}
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 font-mono text-[13px] uppercase"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700">Website (optional)</label>
                  <input
                    type="url"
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
