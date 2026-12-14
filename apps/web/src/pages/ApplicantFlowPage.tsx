import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type {
  CaseState,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  WorkflowStep,
} from '@openkyc/core/browser';
import { ApplicantShell, type Brand } from '../components/applicant/ApplicantShell.tsx';
import { CompleteScreen } from '../components/applicant/CompleteScreen.tsx';
import {
  CompanyDetailsStep,
  CorporateDocumentsStep,
  RegistryOwnershipStep,
  type RegistrySuggestion,
} from '../components/applicant/KybSteps.tsx';
import {
  IdDocumentStep,
  ProofOfAddressStep,
  SelfieStep,
  type UploadCounts,
} from '../components/applicant/KycSteps.tsx';
import type { LivenessProgress } from '../components/applicant/LivenessCapture.tsx';
import { QuestionnaireStep } from '../components/applicant/QuestionnaireStep.tsx';
import { apiFetch, ApiError } from '../lib/api.ts';

interface ApplicantPayload {
  caseId: string;
  referenceCode: string;
  subjectType: 'person' | 'business';
  state: CaseState;
  returnUrl: string | null;
  requestedSteps: string[];
  rfiMessage: string | null;
  retentionDays: number;
  brand: Brand;
  workflow: { name: string; steps: WorkflowStep[] };
  questionnaire: QuestionnaireTemplate;
  profile: Record<string, unknown>;
  progress: { uploads: UploadCounts; liveness: LivenessProgress; questionnaire: boolean };
  missingSteps: string[];
  questionnaireAnswers: QuestionnaireAnswers;
}

/** What each step asks of the person, in their terms. */
const STEP_COPY: Partial<Record<WorkflowStep['kind'], { title: string; lead: string }>> = {
  id_document: {
    title: 'Photograph your ID',
    lead: 'We check it is genuine and matches the details you gave.',
  },
  liveness_selfie: { title: 'Take a video selfie', lead: 'So we can match your face to your ID.' },
  proof_of_address: { title: 'Confirm your address', lead: 'A document that shows where you live.' },
  company_details: { title: 'About the company', lead: 'We look it up in the official registry.' },
  registry_ownership: { title: 'Who owns the company', lead: 'Check what the registry says.' },
  corporate_documents: { title: 'Company documents', lead: 'The certificate from the registry.' },
  questionnaire: { title: 'A few questions', lead: 'About how you’ll use the account.' },
};

const text = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const withoutBlanks = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim() !== ''));

export function ApplicantFlowPage() {
  const { token } = useParams();
  const [flow, setFlow] = useState<ApplicantPayload | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [companyName, setCompanyName] = useState('');
  const [companyReg, setCompanyReg] = useState('');
  const [companyJurisdiction, setCompanyJurisdiction] = useState('GB');
  const [companyWebsite, setCompanyWebsite] = useState('');
  const [companyActivity, setCompanyActivity] = useState('');
  const [registryMatch, setRegistryMatch] = useState<RegistrySuggestion | null>(null);
  const [answers, setAnswers] = useState<QuestionnaireAnswers>({});
  const [submittedState, setSubmittedState] = useState<CaseState | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const refresh = useCallback(async () => {
    if (!token) return;
    const res = await apiFetch<ApplicantPayload>(`/api/applicant/${token}`);
    setFlow(res);
    return res;
  }, [token]);

  useEffect(() => {
    if (!token) return;
    apiFetch<ApplicantPayload>(`/api/applicant/${token}`)
      .then((res) => {
        setFlow(res);
        setAnswers(res.questionnaireAnswers ?? {});
        if (res.subjectType === 'business') {
          setCompanyName(text(res.profile['legalName']));
          setCompanyReg(text(res.profile['registrationNumber']));
          setCompanyJurisdiction(text(res.profile['jurisdiction'], 'GB'));
          setCompanyWebsite(text(res.profile['website']));
          setCompanyActivity(text(res.profile['declaredActivity']));
        }
        if (res.state !== 'awaiting_applicant') setSubmittedState(res.state);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load verification link.'))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div
        className="flex min-h-dvh items-center justify-center bg-ink-50 text-ink-400"
        data-testid="applicant-loading"
      >
        <Loader2 size={22} className="animate-spin" />
      </div>
    );
  }
  if (!flow || !token) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-ink-50 p-4">
        <div className="surface-card max-w-sm p-7 text-center" data-testid="applicant-link-unavailable">
          <p className="text-[15px] font-semibold text-ink-950">This link isn’t working</p>
          <p className="body-pretty mt-1.5 text-[13px] leading-relaxed text-ink-500">
            {error || 'It may have expired or been withdrawn.'} Ask the business that sent it for a new one.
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
  const isLast = stepIdx === activeSteps.length - 1;
  const { uploads, liveness } = flow.progress;

  /** Whether the person has done what this step asks; optional steps can be skipped. */
  const stepComplete = (kind: WorkflowStep['kind']): boolean => {
    if (kind === 'id_document') return uploads.id_front > 0;
    if (kind === 'liveness_selfie') return liveness.settled;
    if (kind === 'proof_of_address') return uploads.proof_of_address > 0;
    if (kind === 'corporate_documents') return uploads.corporate_document > 0;
    return true;
  };
  const complete = currentStep ? stepComplete(currentStep.kind) : true;
  const canContinue = complete || !currentStep?.required;

  const lookupRegistry = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ found: boolean; company: RegistrySuggestion | null }>(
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
        setError('We couldn’t find the company automatically. You can continue and upload its certificate.');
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
          body: JSON.stringify(
            withoutBlanks({
              legalName: companyName,
              registrationNumber: companyReg,
              jurisdiction: companyJurisdiction,
              website: companyWebsite,
              declaredActivity: companyActivity,
            }),
          ),
        });
      }
      if (currentStep.kind === 'questionnaire') {
        await apiFetch(`/api/applicant/${token}/questionnaire`, {
          method: 'POST',
          body: JSON.stringify({ answers }),
        });
      }
      if (!isLast) {
        setStepIdx((i) => i + 1);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await apiFetch<{ state: CaseState }>(`/api/applicant/${token}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          fingerprintHash: btoa(`${navigator.userAgent}|${timezone}`).slice(0, 32),
          timezone,
          language: navigator.language,
        }),
      });
      setJustSubmitted(true);
      setSubmittedState(res.state);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'incomplete') {
        const latest = await refresh();
        const firstMissing = activeSteps.findIndex((s) => latest?.missingSteps.includes(s.kind));
        if (firstMissing >= 0) setStepIdx(firstMissing);
      }
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const onUploaded = () => void refresh();
  const copy = currentStep ? STEP_COPY[currentStep.kind] : undefined;

  return (
    <ApplicantShell
      brand={flow.brand}
      progress={submittedState ? undefined : { step: stepIdx + 1, total: activeSteps.length }}
    >
      {submittedState ? (
        <CompleteScreen
          state={submittedState}
          caseId={flow.caseId}
          brandName={flow.brand.name}
          referenceCode={flow.referenceCode}
          retentionDays={flow.retentionDays}
          returnUrl={flow.returnUrl}
          autoReturn={justSubmitted}
        />
      ) : currentStep ? (
        <div key={currentStep.id} className="fade-in flex flex-1 flex-col">
          {flow.rfiMessage && (
            <div className="mb-4 rounded-xl border border-review/25 bg-review-soft px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-800">
              <strong className="block text-review">{flow.brand.name} asked for a little more</strong>
              {flow.rfiMessage}
            </div>
          )}
          <h1 className="heading-balance text-[22px] font-semibold tracking-tight text-ink-950">
            {copy?.title ?? currentStep.label}
          </h1>
          <p className="body-pretty mt-1 mb-5 text-[13.5px] leading-relaxed text-ink-500">
            {copy?.lead ?? ''}
            {!currentStep.required && <span className="text-ink-400"> Optional.</span>}
          </p>

          {currentStep.kind === 'id_document' && (
            <IdDocumentStep token={token} uploads={uploads} onUploaded={onUploaded} />
          )}
          {currentStep.kind === 'liveness_selfie' && (
            <SelfieStep token={token} progress={liveness} onChange={onUploaded} />
          )}
          {currentStep.kind === 'proof_of_address' && (
            <ProofOfAddressStep token={token} uploads={uploads} onUploaded={onUploaded} />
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
              token={token}
              uploaded={uploads.corporate_document > 0}
              onUploaded={onUploaded}
            />
          )}
          {currentStep.kind === 'questionnaire' && (
            <QuestionnaireStep questionnaire={flow.questionnaire} answers={answers} onChange={setAnswers} />
          )}

          {error && (
            <p
              data-testid="applicant-error"
              role="alert"
              className="fade-in mt-4 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[12.5px] text-declined"
            >
              {error}
            </p>
          )}

          <div className="sticky bottom-0 mt-auto flex items-center gap-2 bg-white pt-6 pb-1">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => i - 1)}
                aria-label="Back"
                data-testid="applicant-back-button"
                className="btn-press flex size-11 items-center justify-center rounded-xl border border-border text-ink-700 hover:bg-ink-50"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <button
              type="button"
              disabled={busy || !canContinue}
              onClick={handleNextOrSubmit}
              data-testid="applicant-next-button"
              className="btn-press flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[14px] font-medium text-white disabled:opacity-40"
              style={{ backgroundColor: 'var(--ink-950)' }}
            >
              {busy ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <>
                  {isLast ? 'Submit' : complete || currentStep.required ? 'Continue' : 'Skip for now'}
                  {!isLast && <ArrowRight size={15} />}
                </>
              )}
            </button>
          </div>
        </div>
      ) : null}
    </ApplicantShell>
  );
}
