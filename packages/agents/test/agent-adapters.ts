import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import type { AgentAdapters } from '../src/index.ts';

/** Offline adapters for a test: no registries or media, an empty list. A test overrides what it needs. */
export const agentAdapters = (overrides: Partial<AgentAdapters> = {}): AgentAdapters => ({
  registries: [],
  screening: new LocalSanctionsAdapter(async () => []),
  media: null,
  decisionModel: new DeterministicDecisionAdapter(),
  llm: new DeterministicModelAdapter(),
  deviceIp: new BuiltinDeviceIpAdapter(),
  ...overrides,
});
