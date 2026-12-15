import { randomUUID } from 'node:crypto';
import type { CheckResult, RecommendationClaim, ScreeningMatchRecord } from '@openkyc/core';
import type { EvidenceLedger } from './ledger.ts';
import type { ScreeningTarget } from './specialist-registry.ts';
import type { AgentAdapters } from './types.ts';

export async function runScreeningAndMediaSpecialist(
  targets: ScreeningTarget[],
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
  runMedia: boolean,
): Promise<{ checks: CheckResult[]; claims: RecommendationClaim[]; matches: ScreeningMatchRecord[] }> {
  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  const matches: ScreeningMatchRecord[] = [];
  const seenNames = new Set<string>();
  const uniqueTargets = targets.filter((t) => {
    const key = `${t.kind}:${t.name.toLowerCase()}`;
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });

  const t0 = Date.now();
  const screenEv = ledger.addEvidence({
    kind: 'screening_result',
    title: `Screening across ${uniqueTargets.length} subject(s)`,
    source: adapters.screening.descriptor.name,
    metadata: { screenedCount: uniqueTargets.length },
  });

  for (const target of uniqueTargets) {
    const candidates = await adapters.screening.screen({
      name: target.name,
      entityType: target.kind,
      birthYear: target.birthYear,
      nationality: target.nationality,
    });
    for (const cand of candidates) {
      const judgment = await adapters.decisionModel.judgeScreeningMatch({
        subjectName: target.name,
        subjectBirthYear: target.birthYear,
        subjectNationality: target.nationality,
        matchedName: cand.matchedName,
        matchedBirthYear: cand.matchedBirthYear,
        matchedNationality: cand.matchedNationality,
        listName: cand.listName,
        programs: cand.programs,
      });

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
        jevFalsePositiveProb: judgment.falsePositiveProbability,
        status: 'pending',
        evidenceId: screenEv.id,
        sourceUrl: cand.sourceUrl,
        details: { programs: cand.programs, judgment },
      });
    }
  }

  checks.push({
    id: `chk_sanc_${randomUUID().slice(0, 8)}`,
    kind: 'sanctions_pep',
    label: 'Sanctions & PEP',
    status: matches.length === 0 ? 'passed' : 'review',
    detail:
      matches.length === 0
        ? `Clear across ${uniqueTargets.length} screened name(s)`
        : `${matches.length} possible match(es) waiting for human review`,
    evidenceIds: [screenEv.id],
    riskPoints: matches.length > 0 ? 20 : 0,
    warnings: matches.length > 0 ? ['A person must confirm or dismiss every possible match.'] : [],
    data: { screenedCount: uniqueTargets.length, matchCount: matches.length },
  });

  claims.push({
    text:
      matches.length === 0
        ? `Sanctions and PEP screening clear across ${uniqueTargets.length} name(s).`
        : `${matches.length} possible sanctions/PEP match(es) identified; a reviewer must confirm or dismiss.`,
    evidenceIds: [screenEv.id],
    tone: matches.length === 0 ? 'positive' : 'warning',
  });

  ledger.addTrace({
    kind: 'tool',
    specialist: 'screening',
    title: `Screened ${uniqueTargets.length} name(s) against watchlists`,
    toolCall: `${adapters.screening.descriptor.id}.screen(${uniqueTargets.length} entities)`,
    resultSummary:
      matches.length === 0
        ? 'No watchlist matches found'
        : `${matches.length} possible match(es) triaged with decision model`,
    tone: matches.length === 0 ? 'approved' : 'review',
    durationMs: Date.now() - t0,
    evidenceIds: [screenEv.id],
  });

  if (runMedia && uniqueTargets.length > 0 && !adapters.media) {
    checks.push({
      id: `chk_med_${randomUUID().slice(0, 8)}`,
      kind: 'adverse_media',
      label: 'Adverse media',
      // The workflow asked for this check; one that could not run needs a person, never a pass.
      status: 'review',
      detail: 'No adverse media source is configured, so this check did not run.',
      evidenceIds: [],
      riskPoints: 0,
      warnings: ['Adverse media was not searched. Configure a media source under Settings → Providers.'],
      data: { notRun: 'provider_not_configured' },
    });
  }

  if (runMedia && uniqueTargets.length > 0 && adapters.media) {
    const media = adapters.media;
    const primary = uniqueTargets[0];
    if (primary) {
      const articles = await media.search({ name: primary.name, limit: 5 });
      const relevant: Array<{ title: string; url: string; probability: number; severity: string }> = [];
      for (const art of articles) {
        const j = await adapters.decisionModel.judgeAdverseMedia({
          subjectName: primary.name,
          articleTitle: art.title,
          articleSnippet: art.snippet ?? art.title,
        });
        if (j.relevantFinancialCrimeProbability >= 0.55) {
          relevant.push({
            title: art.title,
            url: art.url,
            probability: j.relevantFinancialCrimeProbability,
            severity: j.severity,
          });
        }
      }

      const mediaEv = ledger.addEvidence({
        kind: 'media_result',
        title: `Adverse media search · ${articles.length} article(s)`,
        source: media.descriptor.name,
        metadata: { articlesChecked: articles.length, relevant },
      });

      checks.push({
        id: `chk_med_${randomUUID().slice(0, 8)}`,
        kind: 'adverse_media',
        label: 'Adverse media',
        status: relevant.length === 0 ? 'passed' : 'review',
        detail:
          relevant.length === 0
            ? `${articles.length} articles checked · 0 relevant`
            : `${relevant.length} potentially adverse article(s) flagged`,
        evidenceIds: [mediaEv.id],
        riskPoints: relevant.length > 0 ? 18 : 0,
        warnings: relevant.map((r) => `Adverse media (${r.severity}): ${r.title}`),
        data: { articlesChecked: articles.length, relevant },
      });
    }
  }

  return { checks, claims, matches };
}
