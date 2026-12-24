import type {
  CaseState,
  ConsentNotice,
  QuestionnaireAnswers,
  QuestionnaireTemplate,
  WorkflowStep,
} from '@openkyc/core/browser';
import { ApiError } from '../../lib/api.ts';
import { ADDRESS_STEP } from './AddressStep.tsx';
import type { Brand } from './ApplicantShell.tsx';
import { stepDone, type ApplicantProgress } from './steps.ts';

interface ApplicantSummary {
  caseId: string;
  referenceCode: string;
  returnUrl: string | null;
  retentionDays: number;
  brand: Brand;
}

export interface ActiveApplicantPayload extends ApplicantSummary {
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

export interface ClosedApplicantPayload extends ApplicantSummary {
  state: Exclude<CaseState, 'awaiting_applicant'>;
}

export type ApplicantPayload = ActiveApplicantPayload | ClosedApplicantPayload;

export type ApplicantStep = WorkflowStep | typeof ADDRESS_STEP;

export const activeStepsOf = (flow: ActiveApplicantPayload): WorkflowStep[] =>
  flow.requestedSteps.length > 0
    ? flow.workflow.steps
        .filter((s) => flow.requestedSteps.includes(s.kind))
        .map((s) => ({ ...s, required: true }))
    : flow.workflow.steps;

/** The flow's steps, with the address first when it asks for one: it stays once shown, so the steps do not shift. */
export const stepsOf = (flow: ActiveApplicantPayload, withAddress: boolean): ApplicantStep[] =>
  withAddress ? [ADDRESS_STEP, ...activeStepsOf(flow)] : activeStepsOf(flow);

const isDone = (step: ApplicantStep, flow: ActiveApplicantPayload) =>
  step.kind === 'home_address' ? !flow.asksAddress : stepDone(step.kind, flow.progress);

/**
 * Where to pick the flow up: the first step not done once anything has been sent, so a second
 * device, or a reload after the phone's camera app, does not start over. A fresh flow starts at
 * the beginning, since steps with nothing to send cannot say whether they were seen.
 */
export function resumeAt(flow: ActiveApplicantPayload, withAddress: boolean): number {
  const steps = stepsOf(flow, withAddress);
  const { uploads, liveness, questionnaire } = flow.progress;
  const started = Object.values(uploads).some((n) => n > 0) || liveness.state !== null || questionnaire;
  if (!started) return 0;
  const next = steps.findIndex((s) => !isDone(s, flow));
  return next >= 0 ? next : Math.max(steps.length - 1, 0);
}

/**
 * The server refused because the verification is no longer open, or its link has gone: submitted
 * from another device, withdrawn, expired. The page reloads the flow, which shows where it ended.
 */
export const flowClosed = (error: unknown): boolean =>
  error instanceof ApiError && (error.code === 'invalid_state' || error.code === 'not_found');

/** Refusals the server sends as a code with no words of its own, said for the person. */
const SAID: Record<string, string> = {
  missing_required_fields: 'Some questions still need an answer. Answer them and try again.',
  invalid_field_answers: 'Some answers are not what the question asks for. Check them and try again.',
  too_large: 'That is too much to send at once. Shorten your answers and try again.',
  validation_error: 'Some details could not be read. Check them and try again.',
};

/** What to tell the person when a request failed: the server's words, or that it never got there. */
export function problemText(error: unknown): string {
  if (!(error instanceof ApiError))
    return 'We couldn’t reach the server. Check your connection and try again.';
  // A refusal with no words of its own would read "Request failed (400)".
  if (!error.message.startsWith('Request failed')) return error.message;
  return SAID[error.code] ?? 'That didn’t work. Please try again.';
}
