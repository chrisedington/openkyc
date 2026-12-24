import { labelFromKey } from '@openkyc/core/browser';

/**
 * What each audit entry is called, wherever one is shown: the audit log and a case's activity. The
 * stored action stays the thing to cite; this is the same thing in words.
 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'case.created': 'Case created',
  'case.seeded': 'Case created',
  'case.applicant_submitted': 'Applicant finished',
  'case.applicant_timed_out': 'Applicant’s link expired',
  'case.investigation_completed': 'Checks finished',
  'case.investigation_timed_out': 'Checks did not finish in time',
  'case.rerun_requested': 'Checks run again',
  'case.documents_reread': 'Identity photos read again',
  'case.claimed': 'Reviewer picked it up',
  'case.released': 'Reviewer put it back',
  'case.claim_expired': 'Review timed out',
  'case.information_requested': 'More information requested',
  'case.decided': 'Decision recorded',
  'case.api_decided': 'Decision recorded through the API',
  'case.confirmed': 'Second reviewer confirmed',
  'case.disagreed': 'Second reviewer returned it',
  'case.withdrawn': 'Withdrawn',
  'case.exported': 'Exported',
  'case.note_added': 'Note added',
  'case.alert_queue_owner': 'Workspace owners alerted',
  'case.timer.review_sla_breached': 'Waited for review longer than the target',
  'case.timer.second_approval_sla_breached': 'Waited for a second reviewer longer than the target',
  'evidence.viewed': 'Source opened',
  'evidence.file_viewed': 'File viewed',
  'applicant.consented': 'Applicant agreed to the notice',
  'applicant.document_uploaded': 'Applicant sent a document',
  'applicant.liveness_started': 'Applicant started the selfie',
  'applicant.liveness_finished': 'Applicant finished the selfie',
  'screening.false_positive': 'Match marked not a match',
  'screening.confirmed_match': 'Match confirmed',
  'screening.escalated': 'Match escalated',
  'retention.case_data_removed': 'Personal data removed at the end of its retention period',
  'retention.purge_completed': 'Files past their date removed',
  'subject.erased': 'Person or business erased',
  'policy.published': 'Policy published',
  'workflow.published': 'Flow published',
  'questionnaire.published': 'Questionnaire published',
  'provider.configured': 'Provider settings changed',
  'sanctions.index_imported': 'Screening list imported',
  'sanctions.list_removed': 'Screening list removed',
  'api_key.created': 'API key created',
  'api_key.revoked': 'API key revoked',
  'webhook.created': 'Webhook added',
  'webhook.deleted': 'Webhook removed',
  'webhook.resent': 'Webhook sent again',
  'team.invited': 'Person invited',
  'team.invitation_revoked': 'Invitation withdrawn',
  'team.joined': 'Person joined',
  'team.role_changed': 'Role changed',
  'team.member_removed': 'Person removed from the team',
  'team.second_factor_reset': 'Authenticator app reset',
  'workspace.created': 'Workspace created',
  'workspace.updated': 'Workspace details changed',
  'workspace.logo_changed': 'Logo changed',
  'workspace.logo_removed': 'Logo removed',
};

/** An action in words: its label, or the stored value read as a phrase ("case.created" → "Case created"). */
export const auditActionLabel = (action: string): string =>
  AUDIT_ACTION_LABELS[action] ?? labelFromKey(action);

/** Who an entry says acted. Only a kind is stored with the entry, never a name. */
export const AUDIT_ACTOR_LABELS: Record<string, string> = {
  reviewer: 'Reviewer',
  operator: 'Team member',
  user: 'Team member',
  applicant: 'Applicant',
  api: 'API key',
  worker: 'Agent',
  scheduler: 'Scheduled task',
};

export const auditActorLabel = (kind: string): string => AUDIT_ACTOR_LABELS[kind] ?? labelFromKey(kind);

/** Kinds that are the system acting without a person: shown as agent work, never as a person's. */
const AUTOMATED_ACTORS: ReadonlySet<string> = new Set(['worker', 'scheduler']);

export const isAutomatedActor = (kind: string): boolean => AUTOMATED_ACTORS.has(kind);

export interface AuditDetail {
  label: string;
  value: string;
}

const MOST_DETAILS = 5;
const LONGEST_DETAIL = 48;

/**
 * What was stored beside an entry, as short facts: which provider, which version, how many. Only
 * plain values are shown; anything nested, empty or long stays in the stored entry.
 */
export function auditEntryDetails(metadata: Record<string, unknown>): AuditDetail[] {
  const details: AuditDetail[] = [];
  for (const [key, raw] of Object.entries(metadata)) {
    let value = '';
    if (typeof raw === 'boolean') value = raw ? 'yes' : 'no';
    else if (typeof raw === 'number') value = String(raw);
    else if (typeof raw === 'string') value = raw.trim();
    if (value === '' || value.length > LONGEST_DETAIL) continue;
    details.push({ label: labelFromKey(key), value });
    if (details.length === MOST_DETAILS) break;
  }
  return details;
}
