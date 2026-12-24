/** A decision as the case page receives it. The server sends them newest first. */
export interface DecisionRow {
  id: string;
  outcome: string;
  stage: string;
  reason: string;
  actorKind: string;
  actorUserId?: string | null;
  policyVersion: number;
  createdAt: string;
}

export interface ClosingDecision {
  createdAt: string;
  reason: string | null;
  actorUserId: string | null;
  /** The policy closed the case without a person, so the reason is the system's words, not a quote. */
  byPolicy: boolean;
}

/** What the server writes when a second reviewer gives no reason of their own. */
const NO_REASON_GIVEN = /^Second approval (confirmed|disagreed)$/;

const newestFirst = (decisions: readonly DecisionRow[]): DecisionRow[] =>
  decisions.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

/**
 * The outcome a second reviewer is asked to confirm: the newest decision a first reviewer made. A
 * case returned and decided again has earlier proposals too, and they are not the one that waits.
 */
export function proposalOf(decisions: readonly DecisionRow[]): DecisionRow | undefined {
  return newestFirst(decisions).find((d) => d.stage !== 'second_approval');
}

/**
 * What closed a decided case: when, by whom, and why. The moment and the person are the newest
 * decision's. The reason is too, unless a second reviewer confirmed without writing one, when the
 * reason is the first reviewer's.
 */
export function closingDecision(decisions: readonly DecisionRow[]): ClosingDecision | undefined {
  const newest = newestFirst(decisions)[0];
  if (!newest) return undefined;
  const unexplained = newest.stage === 'second_approval' && NO_REASON_GIVEN.test(newest.reason);
  const reason = unexplained ? proposalOf(decisions)?.reason : newest.reason;
  return {
    createdAt: newest.createdAt,
    reason: reason || null,
    actorUserId: newest.actorUserId ?? null,
    byPolicy: newest.stage === 'policy_auto',
  };
}
