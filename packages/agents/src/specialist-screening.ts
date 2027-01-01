import { randomUUID } from 'node:crypto';
import { ScreeningRefusedError, type JudgmentFailure, type MediaArticle } from '@openkyc/adapters';
import {
  JUDGMENT_LINES,
  hasUnscreenedNames,
  isOpenScreeningStatus,
  type CheckReasonCode,
  type CheckResult,
  type RecommendationClaim,
  type ScreeningMatchRecord,
  plural,
} from '@openkyc/core';
import { judge, judgmentUnavailableWarning, type Judged } from './judge.ts';
import type { EvidenceLedger } from './ledger.ts';
import type { ScreeningTarget } from './specialist-registry.ts';
import type { AgentAdapters, CaseInvestigationInput } from './types.ts';

/** A judgment kept with what it judged, or the failures in its place. */
function judgmentDetails<T>(
  judged: Judged<T>,
): { judgment: T } | { judgmentUnavailable: Judged<T> & { ok: false } } {
  return judged.ok ? { judgment: judged.judgment } : { judgmentUnavailable: judged };
}

const MATCH_CODES: Record<ScreeningMatchRecord['listCategory'], CheckReasonCode> = {
  sanctions: 'POSSIBLE_SANCTIONS_MATCH',
  pep: 'POSSIBLE_PEP_MATCH',
  watchlist: 'POSSIBLE_WATCHLIST_MATCH',
  adverse_media: 'ADVERSE_MEDIA_FOUND',
};

const MATCH_RISK_POINTS = 20;

export async function runScreeningAndMediaSpecialist(
  targets: ScreeningTarget[],
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
  runMedia: boolean,
  prior: CaseInvestigationInput['priorScreeningMatches'] = [],
): Promise<{
  checks: CheckResult[];
  claims: RecommendationClaim[];
  matches: ScreeningMatchRecord[];
  retained: NonNullable<CaseInvestigationInput['priorScreeningMatches']>;
  incomplete: boolean;
  /** The names screening ran for, whatever it found: not one it could not reach the list for. */
  screenedNames: string[];
}> {
  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  const matches: ScreeningMatchRecord[] = [];
  const screenedNames: string[] = [];
  const seenNames = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    const key = `${t.kind}:${t.name.toLowerCase()}`;
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });

  const t0 = Date.now();
  const coverage = await adapters.screening.coverage();
  const screenEv = ledger.addEvidence({
    kind: 'screening_result',
    title: `Screening requested for ${plural(uniqueTargets.length, 'subject', 'subjects')}`,
    source: adapters.screening.descriptor.name,
    metadata: { screenedCount: 0, coverage },
  });

  // Screening against an empty list, or screening nobody, clears everyone. That is not a pass.
  const notRun = !coverage.ready
    ? coverage.detail
    : uniqueTargets.length === 0
      ? 'There was no name to screen.'
      : null;
  let screening: CheckResult;
  let failedNames = uniqueTargets.map((t) => t.name);
  if (notRun) {
    screening = {
      id: `chk_sanc_${randomUUID().slice(0, 8)}`,
      kind: 'sanctions_pep',
      label: 'Sanctions & PEP',
      status: 'review',
      detail: `Screening did not run: ${notRun}`,
      evidenceIds: [screenEv.id],
      riskPoints: 0,
      warnings: [
        coverage.ready
          ? 'Sanctions screening did not run: the case named no one to screen.'
          : 'Sanctions screening did not run: no screening source was set up. Set one up on the Providers or Screening lists page.',
      ],
      reasonCodes: [coverage.ready ? 'NO_NAME_TO_SCREEN' : 'PROVIDER_NOT_CONFIGURED'],
      data: {
        notRun: coverage.ready ? 'no_names' : 'provider_not_configured',
        screenedCount: 0,
        matchCount: 0,
      },
    };
  } else {
    let refusal: ScreeningRefusedError | undefined;
    const screened = new Set<ScreeningTarget>();
    let attempts = 0;
    const unjudgedBy: JudgmentFailure[] = [];
    for (const target of uniqueTargets) {
      let candidates: Awaited<ReturnType<typeof adapters.screening.screen>>;
      try {
        attempts++;
        candidates = await adapters.screening.screen({
          name: target.name,
          entityType: target.kind,
          birthYear: target.birthYear,
          nationality: target.nationality,
        });
      } catch (error) {
        if (error instanceof ScreeningRefusedError) {
          refusal = error;
          break;
        }
        continue;
      }
      screened.add(target);
      for (const cand of candidates) {
        const judged = await judge(adapters.decisionModel, (model) =>
          model.judgeScreeningMatch({
            subjectName: target.name,
            subjectBirthYear: target.birthYear,
            subjectNationality: target.nationality,
            matchedName: cand.matchedName,
            matchedBirthYear: cand.matchedBirthYear,
            matchedNationality: cand.matchedNationality,
            listName: cand.listName,
            programs: cand.programs,
          }),
        );
        if (!judged.ok) unjudgedBy.push(...judged.failures);

        matches.push({
          id: `sm_${randomUUID().slice(0, 10)}`,
          subjectName: target.name,
          subjectBirthYear: target.birthYear,
          subjectNationality: target.nationality,
          subjectRole: target.role,
          listName: cand.listName,
          listCategory: cand.category,
          matchedName: cand.matchedName,
          matchedBirthYear: cand.matchedBirthYear,
          matchedNationality: cand.matchedNationality,
          matchScore: cand.matchScore,
          riskScore: cand.riskScore,
          jevFalsePositiveProb: judged.ok ? judged.judgment.falsePositiveProbability : undefined,
          status: 'pending',
          evidenceId: screenEv.id,
          sourceUrl: cand.sourceUrl,
          details: { sourceEntryId: cand.id, programs: cand.programs, ...judgmentDetails(judged) },
        });
      }
    }
    // Pending matches are replaced by name. Keep them if a namesake could not be checked.
    failedNames = uniqueTargets.filter((t) => !screened.has(t)).map((t) => t.name);
    screenedNames.push(...[...screened].map((t) => t.name).filter((name) => !failedNames.includes(name)));
    screenEv.metadata['screenedCount'] = screened.size;
    const failure: CheckReasonCode | undefined = refusal?.creditsExhausted
      ? 'SCREENING_CREDITS_EXHAUSTED'
      : failedNames.length > 0
        ? 'PROVIDER_UNREACHABLE'
        : undefined;
    const clear = matches.length === 0 && !failure;

    screening = {
      id: `chk_sanc_${randomUUID().slice(0, 8)}`,
      kind: 'sanctions_pep',
      label: 'Sanctions & PEP',
      status: clear ? 'passed' : 'review',
      detail:
        failedNames.length > 0
          ? `Screening incomplete. Checked ${screened.size} of ${plural(uniqueTargets.length, 'name', 'names')}.`
          : matches.length === 0
            ? `Clear across ${plural(uniqueTargets.length, 'screened name', 'screened names')}`
            : `${plural(matches.length, 'possible match', 'possible matches')} waiting for human review`,
      evidenceIds: [screenEv.id],
      riskPoints: matches.length > 0 ? MATCH_RISK_POINTS : 0,
      warnings: [
        ...(refusal?.creditsExhausted
          ? ['An owner or admin should add credits with the screening provider, then run the checks again.']
          : failure
            ? ['Check the screening source and run the checks again before deciding.']
            : []),
        ...(matches.length > 0 ? ['A person must confirm or dismiss every possible match.'] : []),
        ...(unjudgedBy.length > 0 ? [judgmentUnavailableWarning(unjudgedBy)] : []),
      ],
      reasonCodes: [
        ...(failure ? [failure] : []),
        ...new Set(matches.map((m) => MATCH_CODES[m.listCategory])),
        ...(unjudgedBy.length > 0 ? ['DECISION_MODEL_UNAVAILABLE' as const] : []),
      ],
      data: {
        screenedCount: screened.size,
        matchCount: matches.length,
        failedCount: failedNames.length,
      },
    };

    const findings = [
      ...(failedNames.length > 0
        ? [
            `screening could not run for ${failedNames.length} of ${plural(uniqueTargets.length, 'name', 'names')}`,
          ]
        : []),
      ...(matches.length > 0
        ? [
            `${plural(matches.length, 'possible sanctions/PEP match', 'possible sanctions/PEP matches')} identified; a reviewer must confirm or dismiss`,
          ]
        : []),
    ];
    claims.push({
      text: clear
        ? `Sanctions and PEP screening clear across ${plural(uniqueTargets.length, 'name', 'names')}.`
        : `${findings.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()),
      evidenceIds: [screenEv.id],
      tone: clear ? 'positive' : 'warning',
    });

    ledger.addTrace({
      kind: 'tool',
      specialist: 'screening',
      title: `Screened ${plural(screened.size, 'name', 'names')} against watchlists`,
      toolCall: `${adapters.screening.descriptor.id}.screen(${plural(attempts, 'entity', 'entities')})`,
      resultSummary: clear ? 'No watchlist matches found' : findings.join('; '),
      tone: clear ? 'approved' : 'review',
      durationMs: Date.now() - t0,
      evidenceIds: [screenEv.id],
    });
  }

  // Only score earlier findings for names this run was meant to check. Other historical
  // rows (for example, a former director) stay on the case under decision 0041.
  const incomplete = hasUnscreenedNames(screening.reasonCodes);
  const unscreened = new Set(failedNames.map((name) => name.trim().toLowerCase()));
  const retained = prior.filter(
    (m) =>
      unscreened.has(m.subjectName.trim().toLowerCase()) &&
      (isOpenScreeningStatus(m.status) || m.status === 'confirmed_match'),
  );
  if (retained.length > 0) {
    if (retained.some((m) => m.status === 'confirmed_match')) screening.status = 'failed';
    screening.riskPoints = MATCH_RISK_POINTS;
    screening.data['matchCount'] = matches.length + retained.length;
    screening.reasonCodes = [
      ...new Set([...screening.reasonCodes, ...retained.map((m) => MATCH_CODES[m.listCategory])]),
    ];
    screening.evidenceIds = [...new Set([...screening.evidenceIds, ...retained.map((m) => m.evidenceId)])];
    screening.warnings.push(
      `Earlier screening found ${plural(retained.length, 'match', 'matches')} for names this run could not check.`,
    );
  }
  checks.push(screening);

  if (runMedia && uniqueTargets.length > 0) {
    if (!adapters.media) {
      checks.push(mediaNotRun('provider_not_configured'));
    } else {
      const searches: Array<{ name: string; articles: MediaArticle[] }> = [];
      let failedCount = 0;
      for (const target of uniqueTargets) {
        try {
          const articles = await adapters.media.search({ name: target.name, limit: 5 });
          searches.push({ name: target.name, articles });
        } catch {
          failedCount++;
        }
      }
      checks.push(
        searches.length > 0
          ? await judgeMedia(adapters, ledger, adapters.media.descriptor.name, searches, failedCount)
          : mediaNotRun('search_failed'),
      );
    }
  }

  return { checks, claims, matches, retained, incomplete, screenedNames };
}

/** The workflow asked for adverse media and it did not run: a person must see that. */
function mediaNotRun(reason: 'provider_not_configured' | 'search_failed'): CheckResult {
  return {
    id: `chk_med_${randomUUID().slice(0, 8)}`,
    kind: 'adverse_media',
    label: 'Adverse media',
    status: 'review',
    detail:
      reason === 'provider_not_configured'
        ? 'No adverse media source is configured, so this check did not run.'
        : 'The adverse media search failed, so this check did not run.',
    evidenceIds: [],
    riskPoints: 0,
    warnings: [
      reason === 'provider_not_configured'
        ? 'Adverse media was not searched. Turn on a media source on the Providers page.'
        : 'Adverse media was not searched. Run the investigation again before deciding.',
    ],
    reasonCodes: [reason === 'provider_not_configured' ? 'PROVIDER_NOT_CONFIGURED' : 'PROVIDER_UNREACHABLE'],
    data: { notRun: reason },
  };
}

async function judgeMedia(
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
  source: string,
  searches: Array<{ name: string; articles: MediaArticle[] }>,
  failedCount: number,
): Promise<CheckResult> {
  const relevant: Array<{
    subjectName: string;
    title: string;
    url: string;
    probability: number;
    severity: string;
    votes?: Array<{ modelId: string; probability: number; severity: string }>;
  }> = [];
  const unjudged: Array<{ subjectName: string; title: string; url: string }> = [];
  const unjudgedBy: JudgmentFailure[] = [];
  const articleCount = searches.reduce((sum, search) => sum + search.articles.length, 0);
  for (const { name, articles } of searches) {
    for (const art of articles) {
      const judged = await judge(adapters.decisionModel, (model) =>
        model.judgeAdverseMedia({
          subjectName: name,
          articleTitle: art.title,
          articleSnippet: art.snippet ?? art.title,
        }),
      );
      if (!judged.ok) {
        unjudged.push({ subjectName: name, title: art.title, url: art.url });
        unjudgedBy.push(...judged.failures);
        continue;
      }
      const j = judged.judgment;
      if (j.relevantFinancialCrimeProbability >= JUDGMENT_LINES.mediaRelevant) {
        relevant.push({
          subjectName: name,
          title: art.title,
          url: art.url,
          probability: j.relevantFinancialCrimeProbability,
          severity: j.severity,
          ...(j.votes
            ? {
                votes: j.votes.map((v) => ({
                  modelId: v.modelId,
                  probability: v.relevantFinancialCrimeProbability,
                  severity: v.severity,
                })),
              }
            : {}),
        });
      }
    }
  }
  const mediaEv = ledger.addEvidence({
    kind: 'media_result',
    title: `Adverse media search · ${plural(articleCount, 'article', 'articles')} across ${plural(searches.length, 'name', 'names')}`,
    source,
    metadata: {
      articlesChecked: articleCount,
      searchedCount: searches.length,
      failedCount,
      relevant,
      unjudged,
    },
  });
  const clear = relevant.length === 0 && unjudged.length === 0 && failedCount === 0;
  return {
    id: `chk_med_${randomUUID().slice(0, 8)}`,
    kind: 'adverse_media',
    label: 'Adverse media',
    status: clear ? 'passed' : 'review',
    detail:
      failedCount > 0
        ? `Media search failed for ${plural(failedCount, 'name', 'names')}; ${plural(articleCount, 'article', 'articles')} checked`
        : relevant.length > 0
          ? `${plural(relevant.length, 'potentially adverse article', 'potentially adverse articles')} flagged`
          : unjudged.length > 0
            ? `${unjudged.length} of ${articleCount} articles could not be judged`
            : `${plural(articleCount, 'article', 'articles')} checked across ${plural(searches.length, 'name', 'names')} · 0 relevant`,
    evidenceIds: [mediaEv.id],
    riskPoints: relevant.length > 0 ? 18 : 0,
    warnings: [
      ...relevant.map((r) => `Adverse media (${r.severity}) for ${r.subjectName}: ${r.title}`),
      ...(unjudgedBy.length > 0 ? [judgmentUnavailableWarning(unjudgedBy)] : []),
      ...(failedCount > 0
        ? ['Adverse media was not searched for some names. Run the investigation again before deciding.']
        : []),
    ],
    reasonCodes: [
      ...(relevant.length > 0 ? (['ADVERSE_MEDIA_FOUND'] as const) : []),
      ...(unjudged.length > 0 ? (['DECISION_MODEL_UNAVAILABLE'] as const) : []),
      ...(failedCount > 0 ? (['PROVIDER_UNREACHABLE'] as const) : []),
    ],
    data: { articlesChecked: articleCount, searchedCount: searches.length, failedCount, relevant, unjudged },
  };
}
