import type {
  AuditVerification,
  CaseDecisionView,
  CaseListPage,
  CreateCaseRequest,
  CreateCaseResponse,
  ListCasesFilters,
  NoteResponse,
  PolicyConfig,
  RecordDecisionRequest,
  RecordDecisionResponse,
  CaseActionResponse,
  WorkflowDefinition,
} from '@openkyc/core';

export interface OpenKYCClientOptions {
  /** Your OpenKYC instance, such as https://kyc.example.com. */
  baseUrl: string;
  /** An API key from Settings → API keys. Keep it on your server. */
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** A refusal from the API. Branch on `code`; `message` is for people. */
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

export interface QueueCounts {
  needsReview: number;
  assignedToMe: number;
  waitingOnApplicant: number;
  highRisk: number;
  investigating: number;
  totalCases: number;
}

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

const path = (caseId: string, rest = '') => `/api/v1/cases/${encodeURIComponent(caseId)}${rest}`;

/**
 * A client for the calls an API key can make. Reviewers' actions (claiming, deciding, resolving
 * screening matches) happen in the console, signed in, and are not here.
 */
export class OpenKYCClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OpenKYCClientOptions) {
    if (!options.baseUrl) throw new Error('OpenKYCClient requires a baseUrl.');
    if (!options.apiKey) throw new Error('OpenKYCClient requires an apiKey.');
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private send(route: string, init: { method?: string; body?: unknown }): Promise<Response> {
    const headers = new Headers({ Authorization: `Bearer ${this.apiKey}` });
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    return this.fetchImpl(`${this.baseUrl}${route}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  /** Turns a refused request into an error carrying the server's code. */
  private async refusal(res: Response): Promise<OpenKYCSdkError> {
    const body = parseJson(await res.text()) as { error?: unknown; message?: unknown } | null;
    return new OpenKYCSdkError(
      res.status,
      typeof body?.error === 'string' ? body.error : 'request_failed',
      typeof body?.message === 'string' ? body.message : `OpenKYC answered HTTP ${res.status}.`,
    );
  }

  private async request<T>(route: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const res = await this.send(route, init);
    if (!res.ok) throw await this.refusal(res);
    return parseJson(await res.text()) as T;
  }

  health(): Promise<{ ok: boolean }> {
    return this.request('/api/health');
  }

  /** Opens a case. Store `id`, and `applicantUrl`: the link is shown only once. */
  createCase(input: CreateCaseRequest): Promise<CreateCaseResponse> {
    return this.request('/api/v1/cases', { method: 'POST', body: input });
  }

  /** Statuses and reason codes, with no personal data: safe to store. */
  getDecision(caseId: string): Promise<CaseDecisionView> {
    return this.request(path(caseId, '/decision'));
  }

  /** Records a decision a person made in your own system, where the case's policy allows it. */
  recordDecision(caseId: string, input: RecordDecisionRequest): Promise<RecordDecisionResponse> {
    return this.request(path(caseId, '/decision'), { method: 'POST', body: input });
  }

  /** Cancels a case and disables the applicant's link. Nothing is erased. */
  withdrawCase(caseId: string, reason: string): Promise<CaseActionResponse> {
    return this.request(path(caseId, '/withdraw'), { method: 'POST', body: { reason } });
  }

  addNote(caseId: string, body: string): Promise<NoteResponse> {
    return this.request(path(caseId, '/notes'), { method: 'POST', body: { body } });
  }

  /** One page of cases, newest change first. Pass `nextCursor` back as `cursor` for the next. */
  listCases(filters: ListCasesFilters = {}): Promise<CaseListPage> {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== '') qs.set(key, String(value));
    }
    const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
    return this.request(`/api/v1/cases${suffix}`);
  }

  /** The full case, with the applicant's details and every finding: for reviewers. */
  getCase(caseId: string): Promise<Record<string, unknown>> {
    return this.request(path(caseId));
  }

  getEvidence(caseId: string, evidenceId: string): Promise<{ evidence: Record<string, unknown> }> {
    return this.request(path(caseId, `/evidence/${encodeURIComponent(evidenceId)}`));
  }

  /** A photo the applicant sent, checked against the hash taken when it arrived. */
  async downloadEvidenceFile(
    caseId: string,
    evidenceId: string,
  ): Promise<{ contentType: string; bytes: Uint8Array }> {
    const res = await this.send(path(caseId, `/evidence/${encodeURIComponent(evidenceId)}/file`), {});
    if (!res.ok) throw await this.refusal(res);
    return {
      contentType: res.headers.get('Content-Type') ?? 'application/octet-stream',
      bytes: new Uint8Array(await res.arrayBuffer()),
    };
  }

  exportCase(caseId: string): Promise<Record<string, unknown>> {
    return this.request(path(caseId, '/export'));
  }

  /** Submits the case on the applicant's behalf and runs the checks. Missing evidence goes to review. */
  investigateCase(caseId: string): Promise<{ ok: true; caseId: string }> {
    return this.request(path(caseId, '/investigate'), { method: 'POST', body: {} });
  }

  listQueues(): Promise<QueueCounts> {
    return this.request('/api/v1/queues');
  }

  listAudit(caseId?: string): Promise<{ events: Array<Record<string, unknown>> }> {
    return this.request(`/api/v1/audit${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''}`);
  }

  /** Checks one case's hash chain, or every chain in the workspace when no case is given. */
  verifyAuditChain(caseId?: string): Promise<AuditVerification> {
    return this.request(`/api/v1/audit/verify${caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''}`);
  }

  /** The newest version of each flow, the one new cases use. Needs the `workflows:manage` scope. */
  listWorkflows(): Promise<{
    workflows: Array<{ id: string; slug: string; version: number; definition: WorkflowDefinition }>;
  }> {
    return this.request('/api/v1/workflows');
  }

  /** The newest version of each policy, the one new cases use. Needs the `workflows:manage` scope. */
  listPolicies(): Promise<{
    policies: Array<{ id: string; slug: string; version: number; config: PolicyConfig }>;
  }> {
    return this.request('/api/v1/policies');
  }
}
