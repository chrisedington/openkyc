import type {
  CaseState,
  PolicyConfig,
  QuestionnaireTemplate,
  RiskLevel,
  SubjectType,
  WorkflowDefinition,
} from '@openkyc/core';

export interface OpenKYCClientOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class OpenKYCSdkError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'OpenKYCSdkError';
    this.status = status;
    this.code = code;
  }
}

export interface CreateCaseInput {
  subjectType: SubjectType;
  policySlug?: string;
  workflowSlug?: string;
  person?: {
    fullName: string;
    email?: string;
    dateOfBirth?: string;
    nationality?: string;
    address?: string;
  };
  business?: {
    legalName: string;
    registrationNumber?: string;
    jurisdiction: string;
    website?: string;
    declaredActivity?: string;
    address?: string;
  };
}

export interface ListCasesFilters {
  queue?: 'needs_review' | 'waiting_on_applicant' | 'monitoring_alerts' | 'investigating' | 'all';
  state?: CaseState;
  subjectType?: SubjectType;
  q?: string;
  limit?: number;
}

export interface CaseSummary {
  id: string;
  referenceCode: string;
  subjectType: SubjectType;
  state: CaseState;
  riskLevel: RiskLevel;
  riskScore: number;
  policySlug: string;
  policyVersion: number;
  updatedAt: string;
  subject: {
    id: string;
    displayName: string;
    jurisdiction: string | null;
    registrationNumber: string | null;
  };
}

export interface QueueCounts {
  needsReview: number;
  assignedToMe: number;
  waitingOnApplicant: number;
  monitoringAlerts: number;
  investigating: number;
  totalCases: number;
}

export class OpenKYCClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OpenKYCClientOptions) {
    if (!options.baseUrl) {
      throw new Error('OpenKYCClient requires a baseUrl.');
    }
    if (!options.apiKey) {
      throw new Error('OpenKYCClient requires an apiKey.');
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${this.apiKey}`);
      headers.set('Accept', 'application/json');
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = { message: text };
        }
      }

      if (!res.ok) {
        throw new OpenKYCSdkError(
          res.status,
          String(parsed['error'] ?? 'request_failed'),
          String(parsed['message'] ?? `OpenKYC API returned HTTP ${res.status}`),
        );
      }

      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<{ ok: boolean; mode: string; timestamp: string }> {
    return this.request('/api/health');
  }

  async listQueues(): Promise<QueueCounts> {
    return this.request('/api/v1/queues');
  }

  async listCases(filters: ListCasesFilters = {}): Promise<{ cases: CaseSummary[] }> {
    const qs = new URLSearchParams();
    if (filters.queue && filters.queue !== 'all') qs.set('queue', filters.queue);
    if (filters.state) qs.set('state', filters.state);
    if (filters.subjectType) qs.set('subjectType', filters.subjectType);
    if (filters.q) qs.set('q', filters.q);
    if (filters.limit) qs.set('limit', String(filters.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/api/v1/cases${suffix}`);
  }

  async createCase(input: CreateCaseInput): Promise<{
    case: { id: string; referenceCode: string; state: CaseState };
    subject: { id: string; displayName: string };
    applicantUrl: string;
    expiresAt: string;
  }> {
    return this.request('/api/v1/cases', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getCase(caseId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}`);
  }

  async getEvidence(caseId: string, evidenceId: string): Promise<{ evidence: Record<string, unknown> }> {
    return this.request(
      `/api/v1/cases/${encodeURIComponent(caseId)}/evidence/${encodeURIComponent(evidenceId)}`,
    );
  }

  async addNote(caseId: string, body: string): Promise<{ note: Record<string, unknown> }> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  }

  async investigateCase(caseId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}/investigate`, {
      method: 'POST',
    });
  }

  async resolveScreeningMatch(
    caseId: string,
    matchId: string,
    input: { status: 'false_positive' | 'confirmed_match' | 'escalated'; reason: string },
  ): Promise<{ ok: boolean }> {
    return this.request(
      `/api/v1/cases/${encodeURIComponent(caseId)}/screening/${encodeURIComponent(matchId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  }

  async decideCase(
    caseId: string,
    input: {
      outcome: 'approved' | 'declined';
      reason: string;
    },
  ): Promise<{ ok: boolean; state: CaseState }> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async requestInfo(
    caseId: string,
    input: { reason: string; requestedSteps: string[] },
  ): Promise<{ ok: boolean; state: CaseState }> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}/request-info`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async exportCase(caseId: string): Promise<Record<string, unknown>> {
    return this.request(`/api/v1/cases/${encodeURIComponent(caseId)}/export`);
  }

  async verifyAuditChain(
    caseId?: string,
  ): Promise<{ valid: boolean; checkedCount: number; brokenAtId?: string }> {
    const qs = caseId ? `?caseId=${encodeURIComponent(caseId)}` : '';
    return this.request(`/api/v1/audit/verify${qs}`);
  }

  async listAudit(caseId?: string): Promise<{ events: Array<Record<string, unknown>> }> {
    const qs = caseId ? `?caseId=${encodeURIComponent(caseId)}` : '';
    return this.request(`/api/v1/audit${qs}`);
  }

  async listWorkflows(): Promise<{
    workflows: Array<{ id: string; slug: string; version: number; definition: WorkflowDefinition }>;
  }> {
    return this.request('/api/v1/workflows');
  }

  async listQuestionnaires(): Promise<{
    questionnaires: Array<{ id: string; slug: string; version: number; definition: QuestionnaireTemplate }>;
  }> {
    return this.request('/api/v1/questionnaires');
  }

  async listPolicies(): Promise<{
    policies: Array<{ id: string; slug: string; version: number; config: PolicyConfig }>;
  }> {
    return this.request('/api/v1/policies');
  }

  async listWebhooks(): Promise<{
    webhooks: Array<{ id: string; url: string; events: string[]; active: boolean }>;
  }> {
    return this.request('/api/v1/webhooks');
  }
}
