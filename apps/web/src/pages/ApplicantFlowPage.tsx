import { ArrowRight, Link2Off, Loader2, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type {
  CaseState,
  ConsentNotice,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  WorkflowStep,
} from '@openkyc/core/browser';
import {
  ADDRESS_COPY,
  ADDRESS_STEP,
  AddressStep,
  addressComplete,
  EMPTY_ADDRESS,
  savedAddress,
  suggestedCountry,
  type HomeAddress,
} from '../components/applicant/AddressStep.tsx';
import { ApplicantShell, ScreenHeading, type Brand } from '../components/applicant/ApplicantShell.tsx';
import { CompleteScreen } from '../components/applicant/CompleteScreen.tsx';
import { ConsentScreen } from '../components/applicant/ConsentScreen.tsx';
import {
  CompanyDetailsStep,
  CorporateDocumentsStep,
  RegistryOwnershipStep,
  type RegistrySuggestion,
} from '../components/applicant/KybSteps.tsx';
import { IdDocumentStep, ProofOfAddressStep, SelfieStep } from '../components/applicant/KycSteps.tsx';
import { PhoneHandoff, useIsComputer } from '../components/applicant/PhoneHandoff.tsx';
import { QuestionnaireStep } from '../components/applicant/QuestionnaireStep.tsx';
import { CAMERA_STEPS, STEP_COPY, stepDone, type ApplicantProgress } from '../components/applicant/steps.ts';
import { apiFetch, ApiError } from '../lib/api.ts';

interface ApplicantSummary {
  caseId: string;
  referenceCode: string;
  returnUrl: string | null;
  retentionDays: number;
  brand: Brand;
}

interface ActiveApplicantPayload extends ApplicantSummary {
  state: 'awaiting_applicant';
  subjectType: 'person' | 'business';
  consent: { given: boolean; notice: ConsentNotice; noticeSha256: string };
  requestedSteps: string[];
  rfiMessage: string | null;
  workflow: { name: string; steps: WorkflowStep[] };
  questionnaire: QuestionnaireTemplate;
  profile: Record<string, unknown>;
  /** The flow compares a home address the business did not send, so it asks the person. */
  asksAddress: boolean;
  progress: ApplicantProgress;
  missingSteps: string[];
  questionnaireAnswers: QuestionnaireAnswers;
}

interface ClosedApplicantPayload extends ApplicantSummary {
  state: Exclude<CaseState, 'awaiting_applicant'>;
}

type ApplicantPayload = ActiveApplicantPayload | ClosedApplicantPayload;

const activeStepsOf = (flow: ActiveApplicantPayload) =>
  flow.requestedSteps.length > 0
    ? flow.workflow.steps
        .filter((s) => flow.requestedSteps.includes(s.kind))
        .map((s) => ({ ...s, required: true }))
    : flow.workflow.steps;

type ApplicantStep = WorkflowStep | typeof ADDRESS_STEP;

/** The flow's steps, with the address first when it asks for one: it stays once shown, so the steps do not shift. */
const stepsOf = (flow: ActiveApplicantPayload, withAddress: boolean): ApplicantStep[] =>
  withAddress ? [ADDRESS_STEP, ...activeStepsOf(flow)] : activeStepsOf(flow);

const isDone = (step: ApplicantStep, flow: ActiveApplicantPayload) =>
  step.kind === 'home_address' ? !flow.asksAddress : stepDone(step.kind, flow.progress);

/**
 * Where to pick the flow up: the first step not done once anything has been sent, so a second
 * device, or a reload after the phone's camera app, does not start over. A fresh flow starts at
 * the beginning, since steps with nothing to send cannot say whether they were seen.
 */
function resumeAt(flow: ActiveApplicantPayload, withAddress: boolean): number {
  const steps = stepsOf(flow, withAddress);
  const { uploads, liveness, questionnaire } = flow.progress;
  const started = Object.values(uploads).some((n) => n > 0) || liveness.state !== null || questionnaire;
  if (!started) return 0;
  const next = steps.findIndex((s) => !isDone(s, flow));
  return next >= 0 ? next : Math.max(steps.length - 1, 0);
}

const text = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
const withoutBlanks = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim() !== ''));

export function ApplicantFlowPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  // This device is the phone a computer handed the flow to; the person goes back to the computer.
  const handedOff = params.get('handoff') === '1';
  const isComputer = useIsComputer();
  const [device, setDevice] = useState<'phone' | 'here' | null>(null);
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
  const [addressStep, setAddressStep] = useState(false);
  const [address, setAddress] = useState<HomeAddress>(EMPTY_ADDRESS);
  const [submittedState, setSubmittedState] = useState<CaseState | null>(null);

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
        if (res.state !== 'awaiting_applicant') return;
        setAddressStep(res.asksAddress);
        if (res.asksAddress) setAddress({ ...EMPTY_ADDRESS, country: suggestedCountry(res.profile) });
        setStepIdx(resumeAt(res, res.asksAddress));
        setAnswers(res.questionnaireAnswers ?? {});
        if (res.subjectType === 'business') {
          setCompanyName(text(res.profile['legalName']));
          setCompanyReg(text(res.profile['registrationNumber']));
          setCompanyJurisdiction(text(res.profile['jurisdiction'], 'GB'));
          setCompanyWebsite(text(res.profile['website']));
          setCompanyActivity(text(res.profile['declaredActivity']));
        }
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Unable to load verification link.'))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div
        className="flex min-h-dvh items-center justify-center bg-ink-50 text-ink-500"
        data-testid="applicant-loading"
      >
        <Loader2 size={22} className="animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading your verification…</span>
      </div>
    );
  }
  if (!flow || !token) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-ink-50 p-4">
        <div className="surface-card max-w-sm p-7 text-center" data-testid="applicant-link-unavailable">
          <span className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-surface-2 text-ink-500">
            <Link2Off size={22} aria-hidden="true" />
          </span>
          <ScreenHeading className="text-[15px] font-semibold text-ink-950">
            This link isn’t working
          </ScreenHeading>
          <p className="body-pretty mt-1.5 text-[13px] leading-relaxed text-ink-500">
            {error || 'It may have expired or been withdrawn.'} Ask the business that sent it for a new one.
          </p>
        </div>
      </main>
    );
  }

  if (flow.state !== 'awaiting_applicant' || submittedState) {
    return (
      <ApplicantShell brand={flow.brand}>
        <CompleteScreen
          state={submittedState ?? flow.state}
          caseId={flow.caseId}
          brandName={flow.brand.name}
          referenceCode={flow.referenceCode}
          retentionDays={flow.retentionDays}
          returnUrl={handedOff ? null : flow.returnUrl}
          autoReturn={submittedState !== null}
          handedOff={handedOff}
        />
      </ApplicantShell>
    );
  }

  const activeSteps = stepsOf(flow, addressStep);
  const currentStep = activeSteps[stepIdx];
  const isLast = stepIdx === activeSteps.length - 1;
  const { uploads, liveness } = flow.progress;
  // The questionnaire is saved when the person moves on, so its own step never waits on it.
  const complete =
    !currentStep || currentStep.kind === 'questionnaire'
      ? true
      : currentStep.kind === 'home_address'
        ? addressComplete(address)
        : stepDone(currentStep.kind, flow.progress);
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
      // Once saved, the address is kept as given: going back shows it, and moving on sends nothing.
      if (currentStep.kind === 'home_address' && flow.asksAddress) {
        const saved = await apiFetch<{ ignored: string[] }>(`/api/applicant/${token}/profile`, {
          method: 'POST',
          body: JSON.stringify({ address: withoutBlanks({ ...address }) }),
        });
        const latest = await refresh();
        const stored = latest?.state === 'awaiting_applicant' ? savedAddress(latest.profile) : null;
        if (stored) setAddress(stored);
        if (saved.ignored.includes('address')) {
          setError('Your address was already saved, so it was kept as it was.');
          return;
        }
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
      setSubmittedState(res.state);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'incomplete') {
        const latest = await refresh();
        const firstMissing = activeSteps.findIndex(
          (s) => latest?.state === 'awaiting_applicant' && latest.missingSteps.includes(s.kind),
        );
        if (firstMissing >= 0) setStepIdx(firstMissing);
      }
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const onUploaded = () => void refresh();
  const copy =
    currentStep?.kind === 'home_address'
      ? ADDRESS_COPY
      : currentStep
        ? STEP_COPY[currentStep.kind]
        : undefined;

  // On a computer, a flow with photos to take starts by offering the person's phone.
  const cameraLeft = activeStepsOf(flow).some(
    (s) => CAMERA_STEPS.has(s.kind) && !stepDone(s.kind, flow.progress),
  );
  // Nothing is taken until the person has read what will be and agreed.
  const needsConsent = !flow.consent.given;
  const onPhone =
    !needsConsent && (device ?? (isComputer && !handedOff && cameraLeft ? 'phone' : 'here')) === 'phone';
  const continueHere = () => {
    setDevice('here');
    void refresh().then((latest) => {
      if (latest?.state === 'awaiting_applicant') setStepIdx(resumeAt(latest, addressStep));
    });
  };

  return (
    <ApplicantShell
      brand={flow.brand}
      progress={needsConsent || onPhone ? undefined : { step: stepIdx + 1, total: activeSteps.length }}
      onBack={!needsConsent && !onPhone && stepIdx > 0 ? () => setStepIdx((i) => i - 1) : undefined}
    >
      {needsConsent ? (
        <ConsentScreen
          token={token}
          brandName={flow.brand.name}
          notice={flow.consent.notice}
          noticeSha256={flow.consent.noticeSha256}
          onAgreed={refresh}
        />
      ) : onPhone ? (
        <PhoneHandoff
          token={token}
          steps={activeStepsOf(flow)}
          progress={flow.progress}
          onFinished={setSubmittedState}
          onContinueHere={continueHere}
        />
      ) : currentStep ? (
        <div key={currentStep.id} className="fade-in flex flex-1 flex-col">
          {flow.rfiMessage && (
            <div className="mb-4 rounded-xl border border-review/25 bg-review-soft px-3.5 py-3 text-[12.5px] leading-relaxed text-ink-800">
              <strong className="block text-review">{flow.brand.name} asked for a little more</strong>
              {flow.rfiMessage}
            </div>
          )}
          <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <ScreenHeading className="heading-balance text-[22px] font-semibold tracking-tight text-ink-950">
              {copy?.title ?? currentStep.label}
            </ScreenHeading>
            {!currentStep.required && (
              <span
                className="rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium text-ink-600"
                data-testid="applicant-step-optional"
              >
                Optional
              </span>
            )}
            {copy?.lead && (
              <p className="body-pretty w-full text-[13.5px] leading-relaxed text-ink-500">{copy.lead}</p>
            )}
          </div>
          {isComputer &&
            !handedOff &&
            currentStep.kind !== 'home_address' &&
            CAMERA_STEPS.has(currentStep.kind) && (
              <button
                type="button"
                onClick={() => setDevice('phone')}
                data-testid="handoff-switch"
                className="-mt-2 mb-4 inline-flex items-center gap-1.5 self-start text-[12.5px] font-medium text-ink-500 underline-offset-2 hover:text-ink-900 hover:underline"
              >
                <Smartphone size={13} /> Use your phone’s camera instead
              </button>
            )}

          {currentStep.kind === 'home_address' && (
            <AddressStep
              value={address}
              onChange={setAddress}
              saved={!flow.asksAddress}
              business={flow.brand.name}
            />
          )}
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

          {/* One button, once the step can go on: the step's own button does the asking until then. */}
          <div className="sticky bottom-0 mt-auto bg-white pt-6 pb-1">
            {canContinue && (
              <button
                type="button"
                disabled={busy}
                onClick={handleNextOrSubmit}
                data-testid="applicant-next-button"
                className={`btn-press fade-in flex h-12 w-full items-center justify-center gap-1.5 rounded-xl text-[14.5px] font-medium disabled:opacity-60 ${
                  complete
                    ? 'bg-ink-950 text-white hover:bg-ink-800'
                    : 'border border-border bg-white text-ink-800 hover:bg-ink-50'
                }`}
              >
                {busy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <>
                    {isLast
                      ? complete
                        ? 'Submit'
                        : 'Submit without it'
                      : complete
                        ? 'Continue'
                        : 'Skip for now'}
                    {!isLast && <ArrowRight size={15} />}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </ApplicantShell>
  );
}
