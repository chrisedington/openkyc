import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CaseDecisionView, CreateCaseResponse } from '@openkyc/core';
import { OpenKYCClient, type QueueCounts } from '@openkyc/sdk';
import { describe, expect, it } from 'vitest';
import { createOpenKYCMcpServer } from '../src/index.ts';

// Typed with the API contract, so a mock cannot describe an answer the server never gives.
const queues: QueueCounts = {
  needsReview: 1,
  assignedToMe: 0,
  waitingOnApplicant: 1,
  highRisk: 0,
  investigating: 0,
  totalCases: 2,
};
const created: CreateCaseResponse = {
  id: 'case_kyb_9',
  referenceCode: 'KYB-9K2M-4XQD',
  subjectId: 'sub_9',
  applicantToken: 'tok_9',
  applicantUrl: 'https://verify.example.com/verify/tok_9',
  status: 'awaiting_applicant',
};
const decision: CaseDecisionView = {
  id: 'case_kyb_9',
  referenceCode: 'KYB-9K2M-4XQD',
  externalRef: 'acct_9',
  metadata: {},
  status: 'in_review',
  state: 'ready_for_review',
  requestedSteps: [],
  checks: [{ kind: 'company_registry', status: 'review', reasonCodes: ['COMPANY_NOT_ACTIVE'] }],
  declineReason: null,
  createdAt: '2026-12-14T09:00:00.000Z',
  updatedAt: '2026-12-14T09:05:00.000Z',
  decidedAt: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const mockMcpFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.endsWith('/api/v1/queues')) return json(queues);
  if (url.endsWith('/api/v1/cases') && init?.method === 'POST') return json(created, 201);
  if (url.endsWith('/api/v1/cases/case_kyb_9/decision')) return json(decision);
  if (url.endsWith('/api/v1/audit/verify?caseId=case_kyb_9')) return json({ valid: true, checkedCount: 4 });
  return json({ error: 'not_found' }, 404);
};

describe('@openkyc/mcp', () => {
  it('exposes scoped read/investigation tools and never exposes final decision tools', async () => {
    const sdk = new OpenKYCClient({
      baseUrl: 'https://verify.example.com',
      apiKey: 'okyc_mcp_test_key',
      fetchImpl: mockMcpFetch,
    });
    const mcpServer = createOpenKYCMcpServer(sdk);
    const client = new Client({ name: 'test-mcp-client', version: '0.1.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);

      expect(names).toContain('list_queues');
      expect(names).toContain('list_cases');
      expect(names).toContain('get_case');
      expect(names).toContain('get_decision');
      expect(names).toContain('open_case');
      expect(names).toContain('get_evidence');
      expect(names).toContain('get_agent_trace');
      expect(names).toContain('add_case_note');
      expect(names).toContain('trigger_investigation');
      expect(names).toContain('verify_audit_chain');

      // Product rule: agents recommend; people decide. Never expose decision tools via MCP.
      expect(names).not.toContain('approve_case');
      expect(names).not.toContain('decline_case');
      expect(names).not.toContain('decide_case');
      expect(names).not.toContain('resolve_sanctions');
      expect(names).not.toContain('record_decision');

      const queuesRes = await client.callTool({ name: 'list_queues', arguments: {} });
      const queuesText = (queuesRes.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      expect(JSON.parse(queuesText).needsReview).toBe(1);

      const opened = await client.callTool({
        name: 'open_case',
        arguments: {
          subjectType: 'business',
          legalName: 'Kestrelmoor Trading Ltd',
          jurisdiction: 'GB',
          registrationNumber: '12847593',
        },
      });
      const openedJson = JSON.parse(
        (opened.content as Array<{ type: string; text: string }>)[0]?.text ?? '{}',
      );
      expect(openedJson).toEqual(created);

      const read = await client.callTool({ name: 'get_decision', arguments: { caseId: 'case_kyb_9' } });
      const readJson = JSON.parse((read.content as Array<{ type: string; text: string }>)[0]?.text ?? '{}');
      expect(readJson.checks[0].reasonCodes).toEqual(['COMPANY_NOT_ACTIVE']);

      const chain = await client.callTool({
        name: 'verify_audit_chain',
        arguments: { caseId: 'case_kyb_9' },
      });
      const chainJson = JSON.parse((chain.content as Array<{ type: string; text: string }>)[0]?.text ?? '{}');
      expect(chainJson.valid).toBe(true);
      expect(chainJson.checkedCount).toBe(4);
    } finally {
      await client.close();
      await mcpServer.close();
    }
  });
});
