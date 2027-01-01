import { randomUUID } from 'node:crypto';
import { safeFetch, type RegistryAdapter } from '@openkyc/adapters';
import {
  JUDGMENT_LINES,
  normalizeEntityName,
  type CheckReasonCode,
  type CheckResult,
  type OwnershipNode,
  type RecommendationClaim,
  plural,
} from '@openkyc/core';
import { judge, judgmentUnavailableWarning } from './judge.ts';
import type { EvidenceLedger } from './ledger.ts';
import type { AgentAdapters, CaseInvestigationInput } from './types.ts';

export interface ScreeningTarget {
  name: string;
  kind: 'person' | 'company';
  birthYear?: number;
  nationality?: string;
  role: string;
}

async function checkRegistry(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
): Promise<{
  checks: CheckResult[];
  claims: RecommendationClaim[];
  ownershipNodes: OwnershipNode[];
  screeningTargets: ScreeningTarget[];
}> {
  const business = input.business;
  if (!business) {
    return { checks: [], claims: [], ownershipNodes: [], screeningTargets: [] };
  }

  const checks: CheckResult[] = [];
  const claims: RecommendationClaim[] = [];
  const ownershipNodes: OwnershipNode[] = [];
  const screeningTargets: ScreeningTarget[] = [
    {
      name: business.legalName,
      kind: 'company',
      nationality: business.jurisdiction,
      role: 'Applicant company',
    },
  ];

  const unreachable = new Set<string>();
  const lookup = async (
    jurisdiction: string,
    registrationNumber?: string,
    legalName?: string,
    lei?: string,
    vatNumber?: string,
  ) => {
    const candidates: RegistryAdapter[] = adapters.registries.filter((r) =>
      r.supportsJurisdiction(jurisdiction),
    );
    for (const adapter of candidates) {
      try {
        const rec = await adapter.lookupCompany({
          jurisdiction,
          registrationNumber,
          legalName,
          lei,
          vatNumber,
        });
        if (rec) return rec;
      } catch {
        // An unreachable registry is not a "not found": remember it so the reviewer is told.
        unreachable.add(adapter.descriptor.name);
      }
    }
    return null;
  };

  const t0 = Date.now();
  const rootRecord = await lookup(
    business.jurisdiction,
    business.registrationNumber,
    business.legalName,
    business.lei,
    business.vatNumber,
  );

  if (!rootRecord) {
    const ev = ledger.addEvidence({
      kind: 'registry_record',
      title: `Registry lookup · ${business.legalName}`,
      source: 'Configured registry adapters',
      metadata: { found: false, jurisdiction: business.jurisdiction, unreachable: [...unreachable] },
    });
    const outage = unreachable.size > 0 ? ` ${[...unreachable].join(', ')} could not be reached.` : '';
    const configured = adapters.registries.some((r) => r.supportsJurisdiction(business.jurisdiction));
    checks.push({
      id: `chk_reg_${randomUUID().slice(0, 8)}`,
      kind: 'company_registry',
      label: 'Registry match',
      status: 'review',
      detail:
        unreachable.size > 0
          ? `The registry lookup did not complete.${outage} Verify the company manually.`
          : configured
            ? 'Company not found in configured registries; manual verification required'
            : `No registry is configured for ${business.jurisdiction}; manual verification required`,
      evidenceIds: [ev.id],
      riskPoints: 18,
      warnings: [
        unreachable.size > 0
          ? `Registry unavailable.${outage}`
          : configured
            ? 'No matching active registry record found.'
            : 'No registry is configured for this jurisdiction.',
      ],
      reasonCodes: [
        unreachable.size > 0
          ? 'PROVIDER_UNREACHABLE'
          : configured
            ? 'COMPANY_NOT_FOUND'
            : 'PROVIDER_NOT_CONFIGURED',
      ],
      data: { found: false, unreachable: [...unreachable] },
    });
    claims.push({
      text:
        unreachable.size > 0
          ? `The registry lookup for ${business.legalName} (${business.jurisdiction}) did not complete;${outage} verify the certificate manually.`
          : `No official registry record found for ${business.legalName} (${business.jurisdiction}); verify certificate manually.`,
      evidenceIds: [ev.id],
      tone: 'warning',
    });
    return { checks, claims, ownershipNodes, screeningTargets };
  }

  const rootEv = ledger.addEvidence({
    kind: 'registry_record',
    title: `${rootRecord.legalName || rootRecord.provider} registry profile`,
    source: `${rootRecord.provider} (${rootRecord.jurisdiction})`,
    metadata: {
      registrationNumber: rootRecord.registrationNumber,
      status: rootRecord.status,
      incorporationDate: rootRecord.incorporationDate,
      registeredAddress: rootRecord.registeredAddress,
      sourceUrl: rootRecord.sourceUrl,
    },
  });

  const submittedName = normalizeEntityName(business.legalName);
  const registryName = normalizeEntityName(rootRecord.legalName);
  const nameMatches = registryName !== '' && submittedName === registryName;
  const invalidVat = rootRecord.vatValid === false;
  if (!nameMatches && !invalidVat) {
    const nameMissing = !registryName;
    checks.push({
      id: `chk_reg_${randomUUID().slice(0, 8)}`,
      kind: 'company_registry',
      label: 'Registry match',
      status: 'review',
      detail: nameMissing
        ? 'The registry record did not provide a company name'
        : 'The registry record names a different company from the application',
      evidenceIds: [rootEv.id],
      riskPoints: 18,
      warnings: ['Verify the company name against its registry record.'],
      reasonCodes: [nameMissing ? 'COMPANY_NAME_NOT_RETURNED' : 'COMPANY_NAME_MISMATCH'],
      data: { record: rootRecord },
    });
    claims.push({
      text: nameMissing
        ? `The registry record did not provide a company name for ${business.legalName}; verify the company identity.`
        : `The registry record names ${rootRecord.legalName}; the application names ${business.legalName}. The names differ, so verify the company identity.`,
      evidenceIds: [rootEv.id],
      tone: 'warning',
    });
    return { checks, claims, ownershipNodes, screeningTargets };
  }

  const isActive = !invalidVat && rootRecord.status.toLowerCase() === 'active';
  checks.push({
    id: `chk_reg_${randomUUID().slice(0, 8)}`,
    kind: 'company_registry',
    label: 'Registry match',
    status: isActive ? 'passed' : 'failed',
    detail: invalidVat
      ? 'The submitted VAT number is invalid'
      : isActive
        ? `Active${rootRecord.incorporationDate ? `, incorporated ${rootRecord.incorporationDate}` : ''}`
        : `Company status is "${rootRecord.status}"`,
    evidenceIds: [rootEv.id],
    riskPoints: isActive ? 0 : 35,
    warnings: isActive ? [] : [`Registry status is ${rootRecord.status}`],
    reasonCodes: isActive ? [] : ['COMPANY_NOT_ACTIVE'],
    data: { record: rootRecord },
  });

  ledger.addTrace({
    kind: 'tool',
    specialist: 'registry',
    title: `Fetched ${rootRecord.jurisdiction} company profile`,
    toolCall: `${rootRecord.provider}.lookupCompany(${rootRecord.registrationNumber})`,
    resultSummary: `${rootRecord.legalName} · ${rootRecord.status} · ${rootRecord.officers.length} officers · ${rootRecord.owners.length} owners`,
    tone: isActive ? 'approved' : 'declined',
    durationMs: Date.now() - t0,
    evidenceIds: [rootEv.id],
  });

  if (invalidVat) {
    claims.push({
      text: 'The registry reports that the submitted VAT number is invalid.',
      evidenceIds: [rootEv.id],
      tone: 'warning',
    });
    return { checks, claims, ownershipNodes, screeningTargets };
  }

  const rootNodeId = `own_${randomUUID().slice(0, 8)}`;
  ownershipNodes.push({
    id: rootNodeId,
    name: rootRecord.legalName,
    kind: 'company',
    jurisdiction: rootRecord.jurisdiction,
    registrationNumber: rootRecord.registrationNumber,
    ownershipPercent: 100,
    controlRoles: ['applicant'],
    isUbo: false,
    screened: false,
    parentId: null,
    sourceEvidenceId: rootEv.id,
  });

  for (const officer of rootRecord.officers) {
    screeningTargets.push({
      name: officer.name,
      kind: 'person',
      birthYear: officer.birthYear,
      nationality: officer.nationality,
      role: officer.role,
    });
  }

  checks.push({
    id: `chk_dir_${randomUUID().slice(0, 8)}`,
    kind: 'directors',
    label: 'Directors',
    status: rootRecord.officers.length > 0 ? 'passed' : 'review',
    detail:
      rootRecord.officers.length > 0
        ? `${plural(rootRecord.officers.length, 'officer', 'officers')} identified from registry`
        : 'No officers listed in registry',
    evidenceIds: [rootEv.id],
    riskPoints: rootRecord.officers.length > 0 ? 0 : 10,
    warnings: [],
    reasonCodes: rootRecord.officers.length > 0 ? [] : ['NO_DIRECTORS_LISTED'],
    data: { officers: rootRecord.officers },
  });

  const visited = new Set<string>([
    `${rootRecord.jurisdiction}:${rootRecord.registrationNumber}`.toUpperCase(),
  ]);
  const uboEvidenceIds = new Set<string>([rootEv.id]);
  const threshold = input.policy.uboThresholdPercent;
  let unresolvedControllingOwner = false;

  const traverseOwners = async (
    parentNodeId: string,
    owners: typeof rootRecord.owners,
    parentEffectiveShare: number,
    depth: number,
    parentEvidenceId: string,
  ): Promise<void> => {
    if (depth > 4) {
      if (
        owners.some((owner) => (parentEffectiveShare * (owner.ownershipPercent ?? 100)) / 100 >= threshold)
      ) {
        unresolvedControllingOwner = true;
      }
      return;
    }
    for (const owner of owners) {
      const share = owner.ownershipPercent ?? 100;
      const effectivePct = Number(((parentEffectiveShare * share) / 100).toFixed(2));
      const nodeId = `own_${randomUUID().slice(0, 8)}`;

      if (owner.kind === 'person') {
        const isUbo = effectivePct >= threshold;
        ownershipNodes.push({
          id: nodeId,
          name: owner.name,
          kind: 'person',
          jurisdiction: owner.jurisdiction,
          ownershipPercent: effectivePct,
          controlRoles: isUbo ? ['ubo'] : ['shareholder'],
          isUbo,
          screened: false,
          parentId: parentNodeId,
          sourceEvidenceId: parentEvidenceId,
        });
        screeningTargets.push({
          name: owner.name,
          kind: 'person',
          nationality: owner.jurisdiction,
          role: isUbo ? `UBO (${effectivePct}%)` : 'Shareholder',
        });
      } else {
        ownershipNodes.push({
          id: nodeId,
          name: owner.name,
          kind: 'company',
          jurisdiction: owner.jurisdiction,
          registrationNumber: owner.registrationNumber,
          ownershipPercent: effectivePct,
          controlRoles: ['holding_company'],
          isUbo: false,
          screened: false,
          parentId: parentNodeId,
          sourceEvidenceId: parentEvidenceId,
        });
        screeningTargets.push({
          name: owner.name,
          kind: 'company',
          nationality: owner.jurisdiction,
          role: `Holding company (${effectivePct}%)`,
        });

        const key = `${owner.jurisdiction ?? ''}:${owner.registrationNumber ?? owner.name}`.toUpperCase();
        if (!visited.has(key) && owner.jurisdiction) {
          visited.add(key);
          const childRecord = await lookup(owner.jurisdiction, owner.registrationNumber, owner.name);
          if (childRecord) {
            const childEv = ledger.addEvidence({
              kind: 'registry_record',
              title: `${childRecord.legalName} extract`,
              source: `${childRecord.provider} (${childRecord.jurisdiction})`,
              metadata: { registrationNumber: childRecord.registrationNumber, status: childRecord.status },
            });
            uboEvidenceIds.add(childEv.id);
            ledger.addTrace({
              kind: 'tool',
              specialist: 'ownership',
              title: `Looked through holding company ${childRecord.legalName}`,
              toolCall: `${childRecord.provider}.lookupCompany(${childRecord.registrationNumber})`,
              resultSummary: `Resolved ${plural(childRecord.owners.length, 'upstream owner', 'upstream owners')}`,
              tone: 'approved',
              durationMs: 120,
              evidenceIds: [childEv.id],
            });
            if (childRecord.owners.length === 0 && effectivePct >= threshold) {
              unresolvedControllingOwner = true;
            }
            await traverseOwners(nodeId, childRecord.owners, effectivePct, depth + 1, childEv.id);
          } else if (effectivePct >= threshold) {
            unresolvedControllingOwner = true;
          }
        } else if (effectivePct >= threshold) {
          unresolvedControllingOwner = true;
        }
      }
    }
  };

  await traverseOwners(rootNodeId, rootRecord.owners, 100, 1, rootEv.id);

  const ubos = ownershipNodes.filter((n) => n.isUbo);
  const ownershipResolved = ubos.length > 0 && !unresolvedControllingOwner;
  checks.push({
    id: `chk_ubo_${randomUUID().slice(0, 8)}`,
    kind: 'ownership_ubo',
    label: 'Beneficial owners',
    status: ownershipResolved ? 'passed' : 'review',
    detail: unresolvedControllingOwner
      ? `A shareholder at or above ${threshold}% could not be traced to natural persons`
      : ubos.length > 0
        ? `${plural(ubos.length, 'natural person', 'natural persons')} resolved at ${threshold}% or more`
        : `No natural person UBO resolved above ${threshold}%`,
    evidenceIds: [...uboEvidenceIds],
    riskPoints: ownershipResolved ? 0 : 12,
    warnings: ownershipResolved ? [] : ['Ownership chain incomplete; collect shareholder register.'],
    reasonCodes: ownershipResolved ? [] : ['BENEFICIAL_OWNER_NOT_RESOLVED'],
    data: { uboCount: ubos.length, threshold },
  });

  claims.push({
    text: isActive
      ? unresolvedControllingOwner
        ? `${rootRecord.legalName} is active in the ${rootRecord.jurisdiction} registry, but beneficial ownership of a controlling shareholder remains unresolved.`
        : `${rootRecord.legalName} is active in the ${rootRecord.jurisdiction} registry with ${plural(ubos.length, 'beneficial owner', 'beneficial owners')} over ${threshold}%.`
      : `${rootRecord.legalName} registry status is "${rootRecord.status}".`,
    evidenceIds: [...uboEvidenceIds],
    tone: isActive && ownershipResolved ? 'positive' : 'warning',
  });

  return { checks, claims, ownershipNodes, screeningTargets };
}

export async function runRegistryAndOwnershipSpecialist(
  input: CaseInvestigationInput,
  adapters: AgentAdapters,
  ledger: EvidenceLedger,
) {
  const result = await checkRegistry(input, adapters, ledger);
  const { checks } = result;
  const business = input.business;
  if (business?.website && business.declaredActivity) {
    let websiteExcerpt = input.websiteHtmlOverride ?? '';
    if (!websiteExcerpt) {
      try {
        const res = await safeFetch(business.website, {
          timeoutMs: 6_000,
          maxBytes: 250_000,
          fetchImpl: adapters.fetchImpl,
        });
        // An error page is not the company's website.
        websiteExcerpt = res.ok
          ? res.text
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 3000)
          : '';
      } catch {
        websiteExcerpt = '';
      }
    }

    const ev = ledger.addEvidence({
      kind: 'website_snapshot',
      title: `Website snapshot · ${business.website}`,
      source: 'SSRF-safe HTTP fetch',
      metadata: { url: business.website, excerptLength: websiteExcerpt.length },
    });

    // With nothing read there is nothing to compare, so no model is asked: an answer could only guess.
    if (!websiteExcerpt) {
      checks.push({
        id: `chk_act_${randomUUID().slice(0, 8)}`,
        kind: 'business_activity',
        label: 'Business activity',
        status: 'review',
        detail: 'Website could not be read',
        evidenceIds: [ev.id],
        riskPoints: 12,
        warnings: ['Review declared activity against public website.'],
        reasonCodes: ['WEBSITE_NOT_RETRIEVED'],
        data: {},
      });
      return result;
    }

    const { legalName, declaredActivity } = business;
    const judged = await judge(adapters.decisionModel, (model) =>
      model.judgeBusinessActivity({ legalName, declaredActivity, websiteExcerpt }),
    );
    if (!judged.ok) {
      checks.push({
        id: `chk_act_${randomUUID().slice(0, 8)}`,
        kind: 'business_activity',
        label: 'Business activity',
        status: 'review',
        detail:
          'The decision model did not answer, so a person must compare the website with the declared activity.',
        evidenceIds: [ev.id],
        riskPoints: 0,
        warnings: [judgmentUnavailableWarning(judged.failures)],
        reasonCodes: ['DECISION_MODEL_UNAVAILABLE'],
        data: { judgmentUnavailable: judged },
      });
      return result;
    }
    const activity = judged.judgment;

    const matchesDeclared = activity.matchesDeclaredActivityProbability >= JUDGMENT_LINES.activityMatch;
    const prohibited = activity.prohibitedRiskProbability >= JUDGMENT_LINES.activityProhibited;
    const aligned = matchesDeclared && !prohibited;
    const reasonCodes: CheckReasonCode[] = [];
    if (!matchesDeclared) {
      reasonCodes.push('BUSINESS_ACTIVITY_MISMATCH');
    }
    if (prohibited) reasonCodes.push('PROHIBITED_ACTIVITY_SUSPECTED');
    checks.push({
      id: `chk_act_${randomUUID().slice(0, 8)}`,
      kind: 'business_activity',
      label: 'Business activity',
      status: aligned ? 'passed' : 'review',
      detail: aligned
        ? `Website aligns with declared activity (${Math.round(activity.matchesDeclaredActivityProbability * 100)}%)`
        : 'Website text does not clearly match declared activity',
      evidenceIds: [ev.id],
      riskPoints: prohibited ? 30 : aligned ? 0 : 12,
      warnings: aligned ? [] : ['Review declared activity against public website.'],
      reasonCodes,
      data: { activity },
    });
  }

  return result;
}
