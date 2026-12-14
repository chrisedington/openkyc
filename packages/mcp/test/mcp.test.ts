import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { OpenKYCClient } from '@openkyc/sdk';
import { describe, expect, it } from 'vitest';
import { createOpenKYCMcpServer } from '../src/index.ts';

const mockMcpFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.endsWith('/api/v1/queues')) {
    return new Response(
      JSON.stringify({
        needsReview: 1,
        assignedToMe: 0,
        waitingOnApplicant: 1,
        monitoringAlerts: 0,
        investigating: 0,
        totalCases: 2,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.endsWith('/api/v1/cases') && init?.method === 'POST') {
    return new Response(
      JSON.stringify({
        case: { id: 'case_kyb_9', referenceCode: 'KYB-9001', state: 'collecting' },
        subject: { id: 'sub_9', displayName: 'Kestrelmoor Trading Ltd' },
        applicantUrl: 'https://verify.example.com/verify/tok_9',
        expiresAt: '2026-12-25T00:00:00.000Z',
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.endsWith('/api/v1/cases/case_kyb_9/notes') && init?.method === 'POST') {
    return new Response(JSON.stringify({ note: { id: 'note_1', body: 'Registry filing cross-checked.' } }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (url.endsWith('/api/v1/audit/verify?caseId=case_kyb_9')) {
    return new Response(JSON.stringify({ valid: true, checkedCount: 4 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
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
      expect(openedJson.case.referenceCode).toBe('KYB-9001');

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
