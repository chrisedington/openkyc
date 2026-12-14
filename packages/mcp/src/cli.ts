#!/usr/bin/env bun
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { OpenKYCClient } from '@openkyc/sdk';
import { createOpenKYCMcpServer } from './server.ts';

async function main(): Promise<void> {
  const baseUrl = process.env['OPENKYC_URL'] ?? process.env['APP_URL'] ?? 'http://127.0.0.1:3000';
  const apiKey = process.env['OPENKYC_API_KEY'];

  if (!apiKey) {
    console.error('OPENKYC_API_KEY is required to run the OpenKYC MCP server.');
    process.exit(1);
  }

  const client = new OpenKYCClient({ baseUrl, apiKey });
  const server = createOpenKYCMcpServer(client);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
