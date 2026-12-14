import { ArrowLeft, ArrowRight, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type { QuestionnaireAnswers, QuestionnaireTemplate, WorkflowStep } from '@openkyc/core/browser';
import {
  CompanyDetailsStep,
  CorporateDocumentsStep,
  RegistryOwnershipStep,
  type RegistrySuggestion,
} from '../components/applicant/KybSteps.tsx';
import { IdDocumentStep, ProofOfAddressStep, SelfieStep } from '../components/applicant/KycSteps.tsx';
import { QuestionnaireStep } from '../components/applicant/QuestionnaireStep.tsx';
import { apiFetch, ApiError } from '../lib/api.ts';

interface ApplicantPayload {
  caseId: string;
  referenceCode: string;
  subjectType: 'person' | 'business';
  state: string;
  requestedSteps: string[];
  rfiMessage: string | null;
  retentionDays: number;
  brand: { name: string; brandColor: string; logo: string | null };
  workflow: { name: string; steps: WorkflowStep[] };
  questionnaire: QuestionnaireTemplate;
  profile: Record<string, unknown>;
  uploadedDocuments: Array<{ id: string; kind: string; title: string }>;
  questionnaireAnswers: QuestionnaireAnswers;
}

export function ApplicantFlowPage() {
  const { token } = useParams();
  const [flow, setFlow] = useState<ApplicantPayload | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Form states
  const [mrzLine1, setMrzLine1] = useState('');
  const [mrzLine2, setMrzLine2] = useState('');
  const [idUploaded, setIdUploaded] = useState(false);
  const [selfieCaptured, setSelfieCaptured] = useState(false);
  const [poaUploaded, setPoaUploaded] = useState(false);
  const [poaIssueDate, setPoaIssueDate] = useState('2026-11-25');
  const [poaText, setPoaText] = useState('');

  // KYB states
  const [companyName, setCompanyName] = useState('');
  const [companyReg, setCompanyReg] = useState('');
  const [companyJurisdiction, setCompanyJurisdiction] = useState('GB');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [companyActivity, setCompanyActivity] = useState('');
  const [registryMatch, setRegistryMatch] = useState<RegistrySuggestion | null>(null);
  const [corpDocUploaded, setCorpDocUploaded] = useState(false);

  const [answers, setAnswers] = useState<QuestionnaireAnswers>({});
  const [submittedState, setSubmittedState] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    apiFetch<ApplicantPayload>(`/api/applicant/${token}`)
      .then((res) => {
        setFlow(res);
        setAnswers(res.questionnaireAnswers ?? {});
        setIdUploaded(res.uploadedDocuments.some((d) => d.kind === 'document'));
        setSelfieCaptured(res.uploadedDocuments.some((d) => d.kind === 'selfie'));
        setPoaUploaded(res.uploadedDocuments.some((d) => d.kind === 'proof_of_address'));
        setCorpDocUploaded(res.uploadedDocuments.some((d) => d.kind === 'corporate_document'));
        if (res.subjectType === 'business') {
          setCompanyName(String(res.profile['legalName'] ?? ''));
          setCompanyReg(String(res.profile['registrationNumber'] ?? ''));
          setCompanyJurisdiction(String(res.profile['jurisdiction'] ?? 'GB'));
          setCompanyWebsite(String(res.profile['website'] ?? ''));
          setCompanyActivity(String(res.profile['declaredActivity'] ?? ''));
        }
        if (res.state !== 'awaiting_applicant') {
          setSubmittedState(res.state);
        }
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load verification link.'))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50 text-ink-500">
        Loading verification…
      </div>
    );
  }
  if (!flow || !token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-50 p-4">
        <div className="surface-card max-w-md p-6 text-center">
          <p className="font-semibold text-ink-950">Verification link unavailable</p>
          <p className="mt-1 text-[13px] text-ink-500">
            {error || 'This link may have expired or been withdrawn.'}
          </p>
        </div>
      </div>
    );
  }

  const activeSteps =
    flow.requestedSteps.length > 0
      ? flow.workflow.steps.filter((s) => flow.requestedSteps.includes(s.kind))
      : flow.workflow.steps;
  const currentStep = activeSteps[stepIdx];
  const progressPct = activeSteps.length > 0 ? Math.round(((stepIdx + 1) / activeSteps.length) * 100) : 100;

  const uploadDoc = async (payload: {
    kind: 'document' | 'selfie' | 'proof_of_address' | 'corporate_document';
    filename: string;
    mrzLines?: string[];
    extractedText?: string;
    issueDate?: string;
    livenessPassed?: boolean;
    faceMatchScore?: number;
  }) => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/applicant/${token}/upload`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          mimeType: 'application/octet-stream',
          contentBase64: btoa(`openkyc-encrypted-specimen-${payload.filename}`),
        }),
      });
      if (payload.kind === 'document') setIdUploaded(true);
      if (payload.kind === 'selfie') setSelfieCaptured(true);
      if (payload.kind === 'proof_of_address') setPoaUploaded(true);
      if (payload.kind === 'corporate_document') setCorpDocUploaded(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const lookupRegistry = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ found: boolean; company: typeof registryMatch }>(
        `/api/applicant/${token}/registry-lookup`,
        {
          method: 'POST',
          body: JSON.stringify({
            jurisdiction: companyJurisdiction,
            registrationNumber: companyReg || undefined,
            legalName: companyName || undefined,
          }),
        },
      );
      if (res.found && res.company) {
        setRegistryMatch(res.company);
        setCompanyName(res.company.legalName);
      } else {
        setError(
          'No automatic registry match found — you can continue and upload your incorporation certificate.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleNextOrSubmit = async () => {
    if (!currentStep) return;
    setError('');
    setBusy(true);
    try {
      if (currentStep.kind === 'company_details' || currentStep.kind === 'registry_ownership') {
        await apiFetch(`/api/applicant/${token}/profile`, {
          method: 'POST',
          body: JSON.stringify({
            legalName: companyName,
            registrationNumber: companyReg,
            jurisdiction: companyJurisdiction,
            website: companyWebsite || undefined,
            declaredActivity: companyActivity || undefined,
          }),
        });
      }

      if (currentStep.kind === 'questionnaire') {
        await apiFetch(`/api/applicant/${token}/questionnaire`, {
          method: 'POST',
          body: JSON.stringify({ answers }),
        });
      }

      if (stepIdx < activeSteps.length - 1) {
        setStepIdx((i) => i + 1);
      } else {
        const fp = btoa(`${navigator.userAgent}|${Intl.DateTimeFormat().resolvedOptions().timeZone}`).slice(
          0,
          32,
        );
        const res = await apiFetch<{ state: string }>(`/api/applicant/${token}/submit`, {
          method: 'POST',
          body: JSON.stringify({
            fingerprintHash: fp,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            language: navigator.language,
          }),
        });
        setSubmittedState(res.state);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please complete required details before continuing.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center bg-ink-50/80 px-4 py-8"
      data-testid="applicant-flow-page"
    >
      <div className="surface-float w-full max-w-md overflow-hidden">
        {/* Branded header matching CollectMock.astro */}
        <div className="px-6 pt-6 pb-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex size-7 items-center justify-center rounded-lg text-[12px] font-semibold text-white"
              style={{ backgroundColor: flow.brand.brandColor || '#0B1517' }}
            >
              {flow.brand.name[0]?.toUpperCase()}
            </span>
            <span className="font-semibold text-ink-950">{flow.brand.name}</span>
            {!submittedState && (
              <span className="ml-auto font-mono text-[11.5px] text-ink-400 tabular">
                Step {stepIdx + 1} of {activeSteps.length}
              </span>
            )}
          </div>
          {!submittedState && (
            <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-ink-100">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${progressPct}%`, backgroundColor: flow.brand.brandColor || '#0E7A6D' }}
              />
            </div>
          )}
        </div>

        <div className="px-6 pb-6">
          {flow.rfiMessage && !submittedState && (
            <div className="mb-4 rounded-xl border border-review/30 bg-review-soft/70 p-3 text-[12.5px] text-review">
              <strong>Additional information requested:</strong> {flow.rfiMessage}
            </div>
          )}
          {error && (
            <div
              data-testid="applicant-error"
              className="mb-4 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[12.5px] text-declined"
            >
              {error}
            </div>
          )}

          {submittedState ? (
            <div className="py-6 text-center" data-testid="applicant-complete-screen">
              <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-approved-soft text-approved">
                <CheckCircle2 size={24} />
              </span>
              <h1 className="mt-4 text-[19px] font-semibold text-ink-950">
                {submittedState === 'approved' ? 'Verification approved' : 'Submitted for verification'}
              </h1>
              <p className="body-pretty mt-2 text-[13.5px] leading-relaxed text-ink-500">
                {submittedState === 'approved'
                  ? `Your verification with ${flow.brand.name} is complete.`
                  : `Thank you. ${flow.brand.name}'s verification team and agents are reviewing your submission. Uploaded images are deleted after ${flow.retentionDays} days.`}
              </p>
              <p className="mt-4 font-mono text-[11.5px] text-ink-400">Reference: {flow.referenceCode}</p>
            </div>
          ) : currentStep ? (
            <div className="space-y-4">
              <div>
                <h1 className="heading-balance text-[19px] font-semibold tracking-tight text-ink-950">
                  {currentStep.label}
                </h1>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-500">
                  Encrypted end-to-end. {flow.brand.name} deletes document images automatically after{' '}
                  {flow.retentionDays} days.
                </p>
              </div>

              {currentStep.kind === 'id_document' && (
                <IdDocumentStep
                  mrzLine1={mrzLine1}
                  mrzLine2={mrzLine2}
                  busy={busy}
                  uploaded={idUploaded}
                  onChangeMrz={(l1, l2) => {
                    setMrzLine1(l1);
                    setMrzLine2(l2);
                  }}
                  onUpload={() =>
                    uploadDoc({
                      kind: 'document',
                      filename: 'passport-upload.jpg',
                      mrzLines: mrzLine1 && mrzLine2 ? [mrzLine1, mrzLine2] : undefined,
                    })
                  }
                />
              )}

              {currentStep.kind === 'liveness_selfie' && (
                <SelfieStep
                  busy={busy}
                  captured={selfieCaptured}
                  onCapture={() =>
                    uploadDoc({
                      kind: 'selfie',
                      filename: 'selfie-liveness.jpg',
                      livenessPassed: true,
                      faceMatchScore: 0.96,
                    })
                  }
                />
              )}

              {currentStep.kind === 'proof_of_address' && (
                <ProofOfAddressStep
                  issueDate={poaIssueDate}
                  text={poaText}
                  busy={busy}
                  uploaded={poaUploaded}
                  onChangeDate={setPoaIssueDate}
                  onChangeText={setPoaText}
                  onUpload={() =>
                    uploadDoc({
                      kind: 'proof_of_address',
                      filename: 'utility-bill.pdf',
                      issueDate: poaIssueDate,
                      extractedText: poaText || `Issuer: Example Utility\nIssue Date: ${poaIssueDate}`,
                    })
                  }
                />
              )}

              {currentStep.kind === 'company_details' && (
                <CompanyDetailsStep
                  companyName={companyName}
                  companyReg={companyReg}
                  companyJurisdiction={companyJurisdiction}
                  companyWebsite={companyWebsite}
                  companyActivity={companyActivity}
                  onLookup={lookupRegistry}
                  onChange={(patch) => {
                    if (patch.companyName !== undefined) setCompanyName(patch.companyName);
                    if (patch.companyReg !== undefined) setCompanyReg(patch.companyReg);
                    if (patch.companyJurisdiction !== undefined)
                      setCompanyJurisdiction(patch.companyJurisdiction);
                    if (patch.companyWebsite !== undefined) setCompanyWebsite(patch.companyWebsite);
                    if (patch.companyActivity !== undefined) setCompanyActivity(patch.companyActivity);
                  }}
                />
              )}

              {currentStep.kind === 'registry_ownership' && (
                <RegistryOwnershipStep registryMatch={registryMatch} />
              )}

              {currentStep.kind === 'corporate_documents' && (
                <CorporateDocumentsStep
                  busy={busy}
                  uploaded={corpDocUploaded}
                  onUpload={() =>
                    uploadDoc({
                      kind: 'corporate_document',
                      filename: 'certificate-of-incorporation.pdf',
                      extractedText: `Company Name: ${companyName || 'Applicant Ltd'}\nRegistration: ${companyReg}`,
                    })
                  }
                />
              )}

              {currentStep.kind === 'questionnaire' && (
                <QuestionnaireStep
                  questionnaire={flow.questionnaire}
                  answers={answers}
                  onChange={setAnswers}
                />
              )}

              <div className="flex items-center gap-2 pt-3">
                {stepIdx > 0 && (
                  <button
                    type="button"
                    onClick={() => setStepIdx((i) => i - 1)}
                    className="btn-press flex items-center gap-1 rounded-xl border border-border px-3.5 py-2.5 text-[13px] font-medium text-ink-700"
                  >
                    <ArrowLeft size={14} /> Back
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleNextOrSubmit}
                  data-testid="applicant-next-button"
                  className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[13.5px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
                >
                  {busy
                    ? 'Processing…'
                    : stepIdx === activeSteps.length - 1
                      ? 'Submit verification'
                      : 'Continue'}
                  {stepIdx < activeSteps.length - 1 ? <ArrowRight size={14} /> : <Sparkles size={14} />}
                </button>
              </div>
            </div>
          ) : null}

          <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-border pt-4 text-[11.5px] text-ink-400">
            <ShieldCheck size={13} className="text-brand" />
            Powered by OpenKYC · Open-source verification
          </div>
        </div>
      </div>
    </div>
  );
}
