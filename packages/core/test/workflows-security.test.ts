import { describe, expect, it } from 'vitest';
import {
  appUrl,
  isProductionAppUrl,
  assertSafeOutboundUrl,
  compileWorkflowToPolicySnapshot,
  computeAuditHash,
  DEFAULT_KYC_POLICY,
  evaluateDeviceIpRisk,
  evaluatePolicy,
  evaluateQuestionnaire,
  evaluateWorkflowBranches,
  generateApiKey,
  haversineDistanceKm,
  isPrivateOrLoopbackIp,
  jaroWinklerSimilarity,
  parseUserAgent,
  requestableSteps,
  sanitizeLogContext,
  scoreWatchlistCandidate,
  signWebhookPayload,
  STARTER_KYC_QUESTIONNAIRE,
  STARTER_KYC_WORKFLOW,
  validatePasswordStrength,
  validatePlainTextName,
  verifyAuditChain,
  WorkflowDefinitionSchema,
  verifyWebhookSignature,
} from '../src/index.ts';

describe('Questionnaires, workflows, and policy evaluation', () => {
  it('offers only enabled interactive retakes from the workflow snapshot', () => {
    const steps = STARTER_KYC_WORKFLOW.steps.map((step) => ({
      ...step,
      enabled: step.kind !== 'id_document',
      interactive: step.kind !== 'liveness_selfie',
    }));
    expect(requestableSteps({ ...STARTER_KYC_WORKFLOW, steps })).toEqual([
      'proof_of_address',
      'questionnaire',
    ]);
  });

  it('evaluates conditional visibility and compliance routing rules', () => {
    const lowRisk = evaluateQuestionnaire(STARTER_KYC_QUESTIONNAIRE, {
      employment_status: 'employed',
      source_of_funds: ['salary'],
      expected_monthly_volume_usd: 3000,
      is_pep: false,
      us_tax_person: false,
    });
    expect(lowRisk.valid).toBe(true);
    expect(lowRisk.visibleFieldIds).not.toContain('crypto_details');
    expect(lowRisk.requiresReview).toBe(false);

    const cryptoPep = evaluateQuestionnaire(STARTER_KYC_QUESTIONNAIRE, {
      employment_status: 'self_employed',
      source_of_funds: ['crypto'],
      expected_monthly_volume_usd: 75000,
      is_pep: true,
      us_tax_person: false,
    });
    expect(cryptoPep.valid).toBe(false);
    expect(cryptoPep.missingRequiredFieldIds).toContain('crypto_details');
    expect(cryptoPep.missingRequiredFieldIds).toContain('pep_role');
    expect(cryptoPep.requiresEdd).toBe(true);
    expect(cryptoPep.requiresSecondApproval).toBe(true);
  });

  it('rejects answers that would bypass questionnaire review rules', () => {
    const result = evaluateQuestionnaire(STARTER_KYC_QUESTIONNAIRE, {
      employment_status: 'employed',
      source_of_funds: ['unlisted'],
      expected_monthly_volume_usd: '75000',
      is_pep: 'true',
      us_tax_person: false,
    });
    expect(result.valid).toBe(false);
    expect(result.invalidFieldIds).toContain('expected_monthly_volume_usd');
    expect(result.invalidFieldIds).toContain('is_pep');
    expect(result.invalidFieldIds).toContain('source_of_funds');
  });

  it('compiles workflows to policies and evaluates branch rules', () => {
    const compiled = compileWorkflowToPolicySnapshot(STARTER_KYC_WORKFLOW, DEFAULT_KYC_POLICY);
    expect(compiled.requiredChecks).toContain('id_document');
    expect(compiled.requiredChecks).toContain('device_ip');

    const branchOut = evaluateWorkflowBranches(STARTER_KYC_WORKFLOW, {
      countries: ['GB'],
      riskScore: 40,
      questionnaireFlags: { review: true, edd: true, secondApproval: true },
      checkStatuses: { id_document: 'passed' },
      possibleMatchCount: 1,
      deviceIsVpnOrTor: true,
    });
    expect(branchOut.forceReviewReasons).toContain('Questionnaire triggered senior second approval.');
    // That branch relays the questionnaire's flag, whose own rules give the second-approval reasons.
    expect(branchOut.forceSecondApprovalReasons).toEqual([]);

    const evalOut = evaluatePolicy({
      policy: DEFAULT_KYC_POLICY,
      checks: [
        {
          id: 'c1',
          kind: 'id_document',
          label: 'ID',
          status: 'passed',
          detail: 'OK',
          evidenceIds: ['e1'],
          riskPoints: 0,
          warnings: [],
          reasonCodes: [],
          data: {},
        },
        {
          id: 'c2',
          kind: 'liveness_face',
          label: 'Selfie',
          status: 'passed',
          detail: 'OK',
          evidenceIds: ['e2'],
          riskPoints: 0,
          warnings: [],
          reasonCodes: [],
          data: {},
        },
        {
          id: 'c3',
          kind: 'questionnaire',
          label: 'Q',
          status: 'passed',
          detail: 'OK',
          evidenceIds: ['e3'],
          riskPoints: 0,
          warnings: [],
          reasonCodes: [],
          data: {},
        },
        {
          id: 'c4',
          kind: 'sanctions_pep',
          label: 'AML',
          status: 'passed',
          detail: 'Clear',
          evidenceIds: ['e4'],
          riskPoints: 0,
          warnings: [],
          reasonCodes: [],
          data: {},
        },
        {
          id: 'c5',
          kind: 'device_ip',
          label: 'IP',
          status: 'passed',
          detail: 'Clean',
          evidenceIds: ['e5'],
          riskPoints: 0,
          warnings: [],
          reasonCodes: [],
          data: {},
        },
      ],
      matches: [],
      subjectCountries: ['GB'],
    });
    expect(evalOut.eligibleForAutoApprove).toBe(true);
    expect(evalOut.riskLevel).toBe('low');
  });
});

describe('Flow branch actions', () => {
  it('refuses an action the investigation would not carry out', () => {
    // A branch that "requires" a step after the applicant has finished cannot ask them for it.
    const flow = {
      ...STARTER_KYC_WORKFLOW,
      branches: [
        {
          id: 'br-poa',
          name: 'High risk asks for proof of address',
          sourceNodeId: 's-id',
          condition: { kind: 'risk_score_gte', threshold: 50 },
          action: { kind: 'require_step', stepKind: 'proof_of_address' },
        },
      ],
    };
    expect(WorkflowDefinitionSchema.safeParse(flow).success).toBe(false);
  });
});

describe('Matching, device/IP, and security controls', () => {
  it('scores fuzzy watchlist candidates with diacritics and birth year deltas', () => {
    expect(jaroWinklerSimilarity('Daniel Reyes', 'Daniel Reyes Mora')).toBeGreaterThan(0.88);
    const match = scoreWatchlistCandidate(
      { name: 'Daniel Reyes', birthYear: 1979, nationality: 'ES' },
      { name: 'Daniel Reyes Mora', birthYear: 1961, nationality: 'VE' },
    );
    expect(match.score).toBeGreaterThan(0.75);
    expect(match.birthYearDelta).toBe(18);
    expect(match.nationalityMatch).toBe(false);
  });

  it('parses user agents, calculates distance, and flags risky sessions', () => {
    const ua = parseUserAgent(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
    );
    expect(ua.browser).toBe('Chrome');
    expect(ua.os).toBe('macOS');
    expect(ua.deviceType).toBe('desktop');
    expect(isPrivateOrLoopbackIp('192.168.1.5')).toBe(true);
    expect(isPrivateOrLoopbackIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrLoopbackIp('8.8.8.8')).toBe(false);
    expect(haversineDistanceKm({ lat: 51.5, lon: -0.12 }, { lat: 40.71, lon: -74.0 })).toBeGreaterThan(5500);

    const report = evaluateDeviceIpRisk({
      ipAddress: '198.51.100.42',
      userAgent: 'HeadlessChrome/128.0',
      browser: 'Chrome',
      os: 'Linux',
      deviceType: 'bot',
      isPrivateIp: false,
      isVpnOrTor: true,
      isDataCenter: true,
      isEmulatorOrHeadless: true,
      distanceToDocumentKm: 5600,
      distanceToAddressKm: 2000,
      duplicateFingerprintCaseIds: ['case-old'],
      duplicateIpCaseIds: [],
      capturedAt: '2026-12-14T12:00:00Z',
    });
    expect(report.riskPoints).toBeGreaterThan(70);
    expect(report.warnings.length).toBeGreaterThanOrEqual(5);
  });

  it('accepts https, or http on this machine only, as the production address', () => {
    expect(isProductionAppUrl('https://verify.example.com')).toBe(true);
    expect(isProductionAppUrl('http://localhost:3000')).toBe(true);
    expect(isProductionAppUrl('http://127.0.0.1:3000')).toBe(true);
    expect(isProductionAppUrl('http://verify.example.com')).toBe(false);
    expect(isProductionAppUrl('http://localhost.example.com')).toBe(false);
    expect(isProductionAppUrl('ftp://localhost')).toBe(false);
    expect(isProductionAppUrl('not a url')).toBe(false);
  });

  it('enforces SSRF URL blocks, audit hash chain integrity, HMAC webhooks, and safe logging', () => {
    expect(appUrl('/verify/abc', 'https://verify.openkyc.dev')).toBe('https://verify.openkyc.dev/verify/abc');
    expect(() => assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => assertSafeOutboundUrl('http://127.0.0.1:8080/internal')).toThrow();
    expect(() => assertSafeOutboundUrl('http://localhost/admin')).toThrow();
    expect(() => assertSafeOutboundUrl('file:///etc/passwd')).toThrow();
    expect(assertSafeOutboundUrl('https://api.gleif.org/api/v1/lei-records').hostname).toBe('api.gleif.org');

    const p1 = { action: 'case.created', caseId: 'c1' };
    const h1 = computeAuditHash('GENESIS', p1);
    const p2 = { action: 'case.claimed', caseId: 'c1' };
    const h2 = computeAuditHash(h1, p2);
    expect(
      verifyAuditChain([
        { id: '1', prevHash: 'GENESIS', entryHash: h1, payload: p1 },
        { id: '2', prevHash: h1, entryHash: h2, payload: p2 },
      ]).valid,
    ).toBe(true);
    expect(
      verifyAuditChain([
        { id: '1', prevHash: 'GENESIS', entryHash: h1, payload: { action: 'tampered' } },
        { id: '2', prevHash: h1, entryHash: h2, payload: p2 },
      ]).valid,
    ).toBe(false);

    const body = JSON.stringify({ event: 'case.status_changed', caseId: 'c1' });
    const sig = signWebhookPayload('whsec_test_123', 1_700_000_000, body);
    expect(verifyWebhookSignature('whsec_test_123', sig, body, { nowMs: 1_700_000_010_000 }).valid).toBe(
      true,
    );
    expect(verifyWebhookSignature('whsec_test_123', sig, body, { nowMs: 1_700_001_000_000 }).valid).toBe(
      false,
    );
    expect(verifyWebhookSignature('wrong_secret', sig, body, { nowMs: 1_700_000_010_000 }).valid).toBe(false);

    const key = generateApiKey('live');
    expect(key.plaintext.startsWith('okyc_live_')).toBe(true);
    expect(key.hash).toHaveLength(64);

    expect(validatePasswordStrength('password123').valid).toBe(false);
    expect(validatePasswordStrength('correct horse battery staple').valid).toBe(true);
    expect(validatePlainTextName('Click https://evil.example').valid).toBe(false);
    expect(validatePlainTextName('Amara Okafor').valid).toBe(true);

    const safe = sanitizeLogContext({
      caseId: 'c1',
      fullName: 'Anna Eriksson',
      nested: { documentNumber: 'L898902C3' },
    });
    expect(safe['caseId']).toBe('c1');
    expect(safe['fullName']).toBe('[REDACTED]');
    expect((safe['nested'] as Record<string, unknown>)['documentNumber']).toBe('[REDACTED]');
  });
});
