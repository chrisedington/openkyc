import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_LABELS,
  auditActionLabel,
  auditActorLabel,
  auditEntryDetails,
  isAutomatedActor,
} from './audit-labels.ts';

const REPO = join(import.meta.dirname, '../../../..');

/** Every source file under a directory, tests left out. */
function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('auditActionLabel', () => {
  it('names an action it knows', () => {
    expect(auditActionLabel('case.decided')).toBe('Decision recorded');
    expect(auditActionLabel('policy.published')).toBe('Policy published');
  });

  it('reads an action it does not know as a phrase', () => {
    expect(auditActionLabel('case.reopened')).toBe('Case reopened');
    expect(auditActionLabel('api_key.rotated')).toBe('API key rotated');
  });

  it('has a label for every action the server, the worker and the packages write', () => {
    const written = new Set<string>();
    const dirs = ['apps/web/server', 'apps/worker/src', 'packages/db/src', 'packages/pipeline/src'];
    for (const file of dirs.flatMap(sources)) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /\baction: (?:[^'\n]*\? )?'([a-z_]+\.[a-z_.]+)'(?: : '([a-z_]+\.[a-z_.]+)')?/g,
      )) {
        written.add(match[1]!);
        if (match[2]) written.add(match[2]);
      }
    }
    expect(written.size).toBeGreaterThan(20);
    expect([...written].filter((action) => !(action in AUDIT_ACTION_LABELS))).toEqual([]);
  });

  it('has a label for the actions built from a case event, a match status or a timer', () => {
    const built = [
      'case.applicant_submitted',
      'case.investigation_timed_out',
      'case.claimed',
      'screening.false_positive',
      'screening.confirmed_match',
      'screening.escalated',
      'case.timer.review_sla_breached',
      'case.timer.second_approval_sla_breached',
    ];
    expect(built.filter((action) => !(action in AUDIT_ACTION_LABELS))).toEqual([]);
  });
});

describe('auditActorLabel', () => {
  it('names who acted, and reads a kind it does not know as a word', () => {
    expect(auditActorLabel('worker')).toBe('Agent');
    expect(auditActorLabel('reviewer')).toBe('Reviewer');
    expect(auditActorLabel('importer')).toBe('Importer');
  });

  it('counts only the system as automated', () => {
    expect(isAutomatedActor('worker')).toBe(true);
    expect(isAutomatedActor('scheduler')).toBe(true);
    expect(isAutomatedActor('reviewer')).toBe(false);
    expect(isAutomatedActor('applicant')).toBe(false);
  });
});

describe('auditEntryDetails', () => {
  it('shows plain values in words and leaves out what is nested, empty or long', () => {
    expect(
      auditEntryDetails({
        provider: 'opensanctions',
        keyChanged: false,
        count: 1200,
        judgeModelIds: ['a', 'b'],
        notice: { version: 3 },
        noticeSha256: 'a'.repeat(64),
        note: '  ',
        missing: null,
      }),
    ).toEqual([
      { label: 'Provider', value: 'opensanctions' },
      { label: 'Key changed', value: 'no' },
      { label: 'Count', value: '1200' },
    ]);
  });

  it('stops at five', () => {
    expect(auditEntryDetails({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 })).toHaveLength(5);
  });
});
