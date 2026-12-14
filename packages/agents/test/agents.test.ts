import { describe, expect, it } from 'vitest';
import { runPublicEvalSuite } from '../src/index.ts';

describe('Public offline KYB & KYC agent evaluation suite', () => {
  it('passes all synthetic scenarios including recursive UBO resolution and prompt-injection defense', async () => {
    const report = await runPublicEvalSuite();
    for (const r of report.results) {
      expect(r.passed, `${r.name}: ${r.details}`).toBe(true);
    }
    expect(report.passedCount).toBe(report.totalCount);
  });
});
