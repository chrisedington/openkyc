export { OpenKYCClient, OpenKYCSdkError, type OpenKYCClientOptions, type QueueCounts } from './client.ts';
export { OpenKYCWebhookError, verifyWebhook } from './webhooks.ts';
// What each decline reason says to the customer, to show when a case is declined, and the longest
// note a case takes.
export {
  DECLINE_REASON_COPY,
  DECLINE_REASONS,
  NOTE_MAX_LENGTH,
  type DeclineReason,
  type DeclineReasonCopy,
} from '@openkyc/core/browser';
export type {
  ApiErrorBody,
  AuditVerification,
  CaseActionResponse,
  CaseDecisionView,
  CaseListItem,
  CaseListPage,
  CaseStatusChangedEvent,
  CreateCaseRequest,
  CreateCaseResponse,
  ListCasesFilters,
  NoteResponse,
  PublicCaseStatus,
  RecordDecisionRequest,
  RecordDecisionResponse,
} from '@openkyc/core';
