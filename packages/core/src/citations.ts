import type { AgentRecommendation, EvidenceSummary, RecommendationClaim } from './types.ts';

export interface CitationValidationResult {
  valid: boolean;
  recommendation: AgentRecommendation;
  rejectedClaims: Array<{ claim: RecommendationClaim; reason: string }>;
}

/**
 * Enforces "no citation, no claim" in code.
 * Any claim that fails to reference at least one persisted evidence ID on the case
 * is rejected and excluded from the stored/displayed recommendation.
 */
export function validateRecommendationCitations(
  recommendation: AgentRecommendation,
  evidence: readonly Pick<EvidenceSummary, 'id'>[],
): CitationValidationResult {
  const validIds = new Set(evidence.map((item) => item.id));
  const acceptedClaims: RecommendationClaim[] = [];
  const rejectedClaims: Array<{ claim: RecommendationClaim; reason: string }> = [];

  for (const claim of recommendation.claims) {
    const uniqueRefs = [...new Set(claim.evidenceIds)];
    if (uniqueRefs.length === 0) {
      rejectedClaims.push({ claim, reason: 'Claim contains no evidence citations.' });
      continue;
    }

    const unresolved = uniqueRefs.filter((id) => !validIds.has(id));
    if (unresolved.length > 0) {
      rejectedClaims.push({
        claim,
        reason: `Unresolved evidence citations: ${unresolved.join(', ')}`,
      });
      continue;
    }

    acceptedClaims.push({
      ...claim,
      evidenceIds: uniqueRefs,
    });
  }

  const valid = rejectedClaims.length === 0 && acceptedClaims.length > 0;
  return {
    valid,
    recommendation: {
      ...recommendation,
      claims: acceptedClaims,
    },
    rejectedClaims,
  };
}
