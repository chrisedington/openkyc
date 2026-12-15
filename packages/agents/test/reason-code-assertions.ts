import { expect } from 'vitest';
import { isCheckReasonCode, type CheckKind, type CheckResult } from '@openkyc/core';

/** Every check that did not pass says why, in codes an API client can act on. */
export function expectEveryNonPassCoded(checks: readonly CheckResult[]): void {
  for (const check of checks) {
    for (const code of check.reasonCodes)
      expect(isCheckReasonCode(code), `${check.kind}: ${code}`).toBe(true);
    if (check.status !== 'passed') {
      expect(check.reasonCodes, `${check.kind} is ${check.status} without a reason code`).not.toEqual([]);
    }
  }
}

export function codesOf(checks: readonly CheckResult[], kind: CheckKind): readonly string[] | undefined {
  return checks.find((c) => c.kind === kind)?.reasonCodes;
}
