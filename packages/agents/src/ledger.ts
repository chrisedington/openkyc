import { randomUUID } from 'node:crypto';
import type { EvidenceSummary, TraceStep } from '@openkyc/core';

export class EvidenceLedger {
  private readonly items: EvidenceSummary[] = [];
  private readonly steps: TraceStep[] = [];
  private readonly nowIso: string;

  constructor(now: Date) {
    this.nowIso = now.toISOString();
  }

  addEvidence(input: {
    kind: EvidenceSummary['kind'];
    title: string;
    source: string;
    summary?: string;
    metadata?: Record<string, unknown>;
  }): EvidenceSummary {
    const item: EvidenceSummary = {
      id: `ev_${randomUUID().slice(0, 12)}`,
      citationNumber: this.items.length + 1,
      kind: input.kind,
      title: input.title,
      source: input.source,
      fetchedAt: this.nowIso,
      summary: input.summary,
      metadata: input.metadata ?? {},
    };
    this.items.push(item);
    return item;
  }

  addTrace(input: Omit<TraceStep, 'id' | 'sequence' | 'timestamp'>): TraceStep {
    const step: TraceStep = {
      ...input,
      id: `tr_${randomUUID().slice(0, 12)}`,
      sequence: this.steps.length + 1,
      timestamp: new Date().toISOString(),
    };
    this.steps.push(step);
    return step;
  }

  getEvidence(): EvidenceSummary[] {
    return [...this.items];
  }

  getTrace(): TraceStep[] {
    return [...this.steps];
  }
}
