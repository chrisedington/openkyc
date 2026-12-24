import { Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { CaseState, QuestionnaireAnswers } from '@openkyc/core/browser';
import {
  ADDRESS_COPY,
  AddressStep,
  addressComplete,
  EMPTY_ADDRESS,
  savedAddress,
  suggestedCountry,
  type HomeAddress,
} from '../components/applicant/AddressStep.tsx';
import { ApplicantShell, ScreenHeading } from '../components/applicant/ApplicantShell.tsx';
import { CompleteScreen } from '../components/applicant/CompleteScreen.tsx';
import { ConsentScreen } from '../components/applicant/ConsentScreen.tsx';
import { deviceId } from '../components/applicant/device.ts';
import type { UploadSlot } from '../components/applicant/DocumentCapture.tsx';
import { focusFirstProblem, nextFieldOnEnter } from '../components/applicant/fields.tsx';
import {
  activeStepsOf,
  flowClosed,
  problemText,
  resumeAt,
  stepsOf,
  type ApplicantPayload,
} from '../components/applicant/flow.ts';
import {
  CompanyDetailsStep,
  CorporateDocumentsStep,
  RegistryOwnershipStep,
} from '../components/applicant/KybSteps.tsx';
import { IdDocumentStep, ProofOfAddressStep, SelfieStep } from '../components/applicant/KycSteps.tsx';
import { LinkUnavailable, LoadFailed, LoadingScreen } from '../components/applicant/LoadScreens.tsx';
import { NextBar, type NextAction } from '../components/applicant/NextBar.tsx';
import { PhoneHandoff, useIsComputer } from '../components/applicant/PhoneHandoff.tsx';
import { answerProblems, askedAnswers } from '../components/applicant/questionnaire-answers.ts';
import { QuestionnaireStep } from '../components/applicant/QuestionnaireStep.tsx';
import { CAMERA_STEPS, STEP_COPY, stepDone, WAITING_FOR } from '../components/applicant/steps.ts';
import { useApplicantFlow } from '../components/applicant/use-applicant-flow.ts';
import { useCompany } from '../components/applicant/use-company.ts';
import { apiFetch, ApiError } from '../lib/api.ts';

const withoutBlanks = (fields: Record<string, string>) =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim() !== ''));

const CHECK_MARKED = 'Check the answers marked above.';

/** The browser tab's name while the flow is open; what it was before comes back when the page goes. */
function useTabTitle(title: string) {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

export function ApplicantFlowPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  // This device is the phone a computer handed the flow to; the person goes back to the computer.
  const handedOff = params.get('handoff') === '1';
  const isComputer = useIsComputer();
  const [device, setDevice] = useState<'phone' | 'here' | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Set by a try to go on: what is missing is pointed out from then, not while the form is fresh.
  const [showProblems, setShowProblems] = useState(false);
  const [problemsShown, setProblemsShown] = useState(0);
  const form = useRef<HTMLFormElement>(null);

  const [answers, setAnswers] = useState<QuestionnaireAnswers>({});
  const [addressStep, setAddressStep] = useState(false);
  const [address, setAddress] = useState<HomeAddress>(EMPTY_ADDRESS);
  const [idStepLabel, setIdStepLabel] = useState<string | null>(null);
  const [submittedState, setSubmittedState] = useState<CaseState | null>(null);
  // Who is being verified. A closed verification no longer says, so it is kept from when it did.
  const [subject, setSubject] = useState<'person' | 'business'>();

  const goTo = useCallback((index: number) => {
    setStepIdx(index);
    setError('');
    setShowProblems(false);
    window.scrollTo(0, 0);
  }, []);

  const { flow, load, stale, refreshing, refresh, reload, note } = useApplicantFlow(
    token,
    (res: ApplicantPayload) => {
      if (res.state !== 'awaiting_applicant') return;
      setSubject(res.subjectType);
      setAddressStep(res.asksAddress);
      if (res.asksAddress) setAddress({ ...EMPTY_ADDRESS, country: suggestedCountry(res.profile) });
      setStepIdx(resumeAt(res, res.asksAddress));
      setAnswers(res.questionnaireAnswers ?? {});
    },
  );
  const active = flow?.state === 'awaiting_applicant' ? flow : null;

  // Refused because the verification closed elsewhere: asking again shows where it ended.
  const onClosed = useCallback(() => void refresh(), [refresh]);
  const company = useCompany(token ?? '', active?.profile ?? null, onClosed);

  // The server has stored the file: the step can go on now, whatever becomes of the refresh.
  const onUploaded = useCallback(
    (slot: UploadSlot) => {
      note((f) => ({
        ...f,
        progress: { ...f.progress, uploads: { ...f.progress.uploads, [slot]: f.progress.uploads[slot] + 1 } },
      }));
      void refresh();
    },
    [note, refresh],
  );
  const onLivenessChange = useCallback(
    (now?: 'passed') => {
      if (now === 'passed') {
        note((f) => ({
          ...f,
          progress: { ...f.progress, liveness: { ...f.progress.liveness, state: 'passed', settled: true } },
        }));
      }
      void refresh();
    },
    [note, refresh],
  );

  useEffect(() => {
    if (problemsShown > 0) focusFirstProblem(form.current);
  }, [problemsShown]);

  const brandName = flow?.brand.name;
  const doing =
    subject === 'business'
      ? 'Verify your company'
      : subject === 'person'
        ? 'Verify your identity'
        : 'Verification';
  // Before the flow has loaded there is no business to name.
  useTabTitle(brandName ? `${doing} · ${brandName}` : 'Verification');

  if (!token || load === 'missing') return <LinkUnavailable />;
  if (!flow) return load === 'failed' ? <LoadFailed onRetry={reload} /> : <LoadingScreen />;

  if (!active || submittedState) {
    return (
      <ApplicantShell brand={flow.brand}>
        <CompleteScreen
          state={submittedState ?? flow.state}
          caseId={flow.caseId}
          brandName={flow.brand.name}
          referenceCode={flow.referenceCode}
          retentionDays={flow.retentionDays}
          subject={subject}
          returnUrl={handedOff ? null : flow.returnUrl}
          autoReturn={submittedState !== null}
          handedOff={handedOff}
        />
      </ApplicantShell>
    );
  }

  const activeSteps = stepsOf(active, addressStep);
  const currentStep = activeSteps[stepIdx];
  const isLast = stepIdx === activeSteps.length - 1;
  const { uploads, liveness } = active.progress;
  const asked = askedAnswers(active.questionnaire, answers);
  const answerIssues = answerProblems(active.questionnaire, asked);
  // The address and the questions are checked when the person goes on, which says what is missing;
  // a step with something to send waits for it.
  const complete =
    !currentStep || currentStep.kind === 'home_address'
      ? true
      : currentStep.kind === 'questionnaire'
        ? Object.keys(answerIssues).length === 0 || currentStep.required
        : stepDone(currentStep.kind, active.progress);
  const canContinue = complete || !currentStep?.required;

  /** Stays on the step and takes the person to the first answer that needs another look. */
  const pointOut = (message: string) => {
    setShowProblems(true);
    setProblemsShown((n) => n + 1);
    setError(message);
  };

  const save = async (): Promise<'saved' | 'stay'> => {
    if (currentStep?.kind === 'company_details' || currentStep?.kind === 'registry_ownership') {
      const result = await company.save();
      note((f) => ({ ...f, profile: { ...f.profile, ...result.saved } }));
      if (result.kept) {
        await refresh();
        setError(
          'Some details were already saved, so they were kept as they were. Check them, then continue.',
        );
        return 'stay';
      }
    }
    // Once saved, the address is kept as given: going back shows it, and moving on sends nothing.
    if (currentStep?.kind === 'home_address' && active.asksAddress) {
      const saved = await apiFetch<{ ignored: string[] }>(`/api/applicant/${token}/profile`, {
        method: 'POST',
        body: JSON.stringify({ address: withoutBlanks({ ...address }) }),
      });
      const kept = saved.ignored.includes('address');
      // Saved as typed, which holds even if asking again fails; one kept from before is asked for.
      if (!kept) note((f) => ({ ...f, asksAddress: false, profile: { ...f.profile, address } }));
      const latest = await refresh();
      const stored = latest?.state === 'awaiting_applicant' ? savedAddress(latest.profile) : null;
      if (stored) setAddress(stored);
      if (kept) {
        setError('Your address was already saved, so it was kept as it was.');
        return 'stay';
      }
    }
    if (currentStep?.kind === 'questionnaire' && complete) {
      await apiFetch(`/api/applicant/${token}/questionnaire`, {
        method: 'POST',
        body: JSON.stringify({ answers: asked }),
      });
      note((f) => ({ ...f, progress: { ...f.progress, questionnaire: true } }));
    }
    return 'saved';
  };

  const handleNextOrSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentStep || busy || !canContinue) return;
    setError('');
    if (currentStep.kind === 'home_address' && active.asksAddress && !addressComplete(address)) {
      pointOut('Add the details marked above.');
      return;
    }
    if (currentStep.kind === 'questionnaire' && Object.keys(answerIssues).length > 0) {
      if (complete) {
        pointOut(CHECK_MARKED);
        return;
      }
      // An optional set of questions is sent whole or not at all: say so once before leaving it out.
      if (Object.keys(asked).length > 0 && !showProblems) {
        pointOut('Answer the questions marked above, or skip this step. A part-finished set is not sent.');
        return;
      }
    }
    if (currentStep.kind === 'company_details' && company.websiteProblem) {
      pointOut(CHECK_MARKED);
      return;
    }
    setBusy(true);
    let submitting = false;
    try {
      if ((await save()) === 'stay') return;
      if (!isLast) {
        goTo(stepIdx + 1);
        return;
      }
      submitting = true;
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await apiFetch<{ state: CaseState }>(`/api/applicant/${token}/submit`, {
        method: 'POST',
        // No device id is sent when this browser cannot keep one; the server then compares nothing.
        body: JSON.stringify({ fingerprintHash: deviceId(), timezone, language: navigator.language }),
      });
      setSubmittedState(res.state);
    } catch (e) {
      // Closed from another device, or the answer to this request was lost on the way back: the
      // server knows which, so ask it before saying anything went wrong.
      if (flowClosed(e) || !(e instanceof ApiError)) {
        const latest = await refresh();
        if (latest && latest.state !== 'awaiting_applicant') {
          if (submitting) setSubmittedState(latest.state);
          return;
        }
      }
      if (e instanceof ApiError && e.code === 'incomplete') {
        const latest = await refresh();
        const firstMissing = activeSteps.findIndex(
          (s) => latest?.state === 'awaiting_applicant' && latest.missingSteps.includes(s.kind),
        );
        if (firstMissing >= 0) goTo(firstMissing);
      }
      if (currentStep.kind === 'questionnaire') setShowProblems(true);
      setError(problemText(e));
    } finally {
      setBusy(false);
    }
  };

  const copy =
    currentStep?.kind === 'home_address'
      ? ADDRESS_COPY
      : currentStep
        ? STEP_COPY[currentStep.kind]
        : undefined;

  const otherWayOn = currentStep?.kind === 'id_document' ? idStepLabel : null;
  const action: NextAction = !currentStep
    ? { kind: 'waiting', for: '' }
    : !canContinue
      ? {
          kind: 'waiting',
          for:
            currentStep.kind === 'liveness_selfie' && liveness.attemptsLeft === 0
              ? 'You can continue in a moment.'
              : ((currentStep.kind === 'home_address' ? undefined : WAITING_FOR[currentStep.kind]) ??
                'Finish this step to continue.'),
        }
      : {
          kind: 'go',
          label: isLast
            ? complete
              ? 'Submit'
              : 'Submit without it'
            : (otherWayOn ?? (complete ? 'Continue' : 'Skip for now')),
          busyLabel: isLast ? 'Submitting…' : 'Saving…',
          primary: complete && otherWayOn === null,
          arrow: !isLast,
        };

  // On a computer, a flow with photos to take starts by offering the person's phone.
  const cameraLeft = activeStepsOf(active).some(
    (s) => CAMERA_STEPS.has(s.kind) && !stepDone(s.kind, active.progress),
  );
  // Nothing is taken until the person has read what will be and agreed.
  const needsConsent = !active.consent.given;
  const onPhone =
    !needsConsent && (device ?? (isComputer && !handedOff && cameraLeft ? 'phone' : 'here')) === 'phone';
  const continueHere = () => {
    setDevice('here');
    void refresh().then((latest) => {
      if (latest?.state === 'awaiting_applicant') goTo(resumeAt(latest, addressStep));
    });
  };

  return (
    <ApplicantShell
      brand={active.brand}
      progress={needsConsent || onPhone ? undefined : { step: stepIdx + 1, total: activeSteps.length }}
      onBack={!needsConsent && !onPhone && stepIdx > 0 ? () => !busy && goTo(stepIdx - 1) : undefined}
    >
      {needsConsent ? (
        <ConsentScreen
          token={token}
          brandName={active.brand.name}
          notice={active.consent.notice}
          noticeSha256={active.consent.noticeSha256}
          onAgreed={refresh}
        />
      ) : onPhone ? (
        <PhoneHandoff
          token={token}
          steps={activeStepsOf(active)}
          progress={active.progress}
          onFinished={setSubmittedState}
          onContinueHere={continueHere}
        />
      ) : currentStep ? (
        <form
          key={currentStep.id}
          ref={form}
          noValidate
          onSubmit={(e) => void handleNextOrSubmit(e)}
          onKeyDown={nextFieldOnEnter}
          className="fade-in flex flex-1 flex-col"
          data-testid="applicant-step"
        >
          {active.rfiMessage && (
            <div
              className="mb-5 rounded-xl border border-review/25 bg-review-soft px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-800"
              data-testid="applicant-rfi"
            >
              <strong className="block text-review">{active.brand.name} asked for a little more</strong>
              {active.rfiMessage}
            </div>
          )}
          <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <ScreenHeading className="heading-balance text-[22px] font-semibold tracking-tight text-ink-950">
              {copy?.title ?? currentStep.label}
            </ScreenHeading>
            {!currentStep.required && (
              <span
                className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[12.5px] font-medium text-ink-600"
                data-testid="applicant-step-optional"
              >
                Optional
              </span>
            )}
            {copy?.lead && (
              <p className="body-pretty w-full text-[14px] leading-relaxed text-ink-600">{copy.lead}</p>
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
                className="btn-press -mt-3 mb-3 -ml-2 inline-flex min-h-11 items-center gap-1.5 self-start rounded-xl px-2 text-[13.5px] font-medium text-ink-600 underline-offset-2 hover:text-ink-950 hover:underline"
              >
                <Smartphone size={14} aria-hidden /> Use your phone’s camera instead
              </button>
            )}

          {currentStep.kind === 'home_address' && (
            <AddressStep
              value={address}
              onChange={(next) => {
                setAddress(next);
                setError('');
              }}
              saved={!active.asksAddress}
              business={active.brand.name}
              showProblems={showProblems}
            />
          )}
          {currentStep.kind === 'id_document' && (
            <IdDocumentStep
              token={token}
              caseId={active.caseId}
              uploads={uploads}
              onOtherWayOn={setIdStepLabel}
              onUploaded={onUploaded}
              onClosed={onClosed}
            />
          )}
          {currentStep.kind === 'liveness_selfie' && (
            <SelfieStep token={token} progress={liveness} onChange={onLivenessChange} />
          )}
          {currentStep.kind === 'proof_of_address' && (
            <ProofOfAddressStep token={token} uploads={uploads} onUploaded={onUploaded} onClosed={onClosed} />
          )}
          {currentStep.kind === 'company_details' && (
            <CompanyDetailsStep
              company={{
                ...company,
                set: (key, value) => {
                  company.set(key, value);
                  setError('');
                },
              }}
              business={active.brand.name}
            />
          )}
          {currentStep.kind === 'registry_ownership' && (
            <RegistryOwnershipStep
              registryMatch={company.lookup.state === 'found' ? company.lookup.company : null}
              business={active.brand.name}
            />
          )}
          {currentStep.kind === 'corporate_documents' && (
            <CorporateDocumentsStep
              token={token}
              uploaded={uploads.corporate_document > 0}
              onUploaded={onUploaded}
              onClosed={onClosed}
            />
          )}
          {currentStep.kind === 'questionnaire' && (
            <QuestionnaireStep
              questionnaire={active.questionnaire}
              answers={answers}
              onChange={(next) => {
                setAnswers(next);
                setError('');
              }}
              problems={showProblems ? answerIssues : {}}
              business={active.brand.name}
            />
          )}

          <NextBar
            action={action}
            busy={busy}
            error={error}
            stale={stale}
            refreshing={refreshing}
            onRefresh={() => void refresh()}
          />
        </form>
      ) : null}
    </ApplicantShell>
  );
}
