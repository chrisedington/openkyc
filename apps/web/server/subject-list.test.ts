import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SubjectListPage } from '@openkyc/core';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

// The people and businesses directory: paged in the database, searchable, and one workspace's only.

let api: ApiFixture;
const people: string[] = [];
const NAMES = ['Lena Varga', 'Tomas Lindqvist', 'Ines Okafor', 'Lena Marsh', 'Priya Nair'];

beforeAll(async () => {
  api = await createApiFixture();
  for (const [n, fullName] of NAMES.entries()) {
    await api.createKycCase(api.keyA, {
      externalRef: `acct_dir_${n + 1}`,
      person: { fullName, dateOfBirth: '1980-01-01', nationality: 'UTO' },
    });
  }
  const res = await api.call(api.keyA, 'GET', '/api/v1/subjects?kind=person');
  people.push(...((await res.json()) as SubjectListPage).subjects.map((s) => s.id));
  await api.call(api.keyA, 'POST', '/api/v1/cases', {
    subjectType: 'business',
    business: { legalName: 'Kestrelmoor Trading Ltd', registrationNumber: '99481736', jurisdiction: 'GB' },
  });
  await api.createKycCase(api.keyB, {
    person: { fullName: 'Lena Varga', dateOfBirth: '1980-01-01', nationality: 'UTO' },
  });
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const list = async (query: string, key = api.keyA) => {
  const res = await api.call(key, 'GET', `/api/v1/subjects${query}`);
  return { status: res.status, body: (await res.json()) as SubjectListPage };
};

describe('the directory', () => {
  it('pages through everyone once, newest first, with their cases counted', async () => {
    expect(people).toHaveLength(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const { status, body } = await list(`?kind=person&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(status).toBe(200);
      expect(
        body.subjects.every((s) => s.kind === 'person' && s.caseCount === 1 && s.openCaseCount === 1),
      ).toBe(true);
      seen.push(...body.subjects.map((s) => s.id));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(people);
  });

  it('finds people by part of a name, and businesses by registration number', async () => {
    const lenas = (await list('?kind=person&q=lena')).body.subjects.map((s) => s.displayName);
    expect(lenas.toSorted()).toEqual(['Lena Marsh', 'Lena Varga']);
    expect((await list('?kind=person&q=acct_dir_3')).body.subjects.map((s) => s.displayName)).toEqual([
      'Ines Okafor',
    ]);
    const [company] = (await list('?kind=business&q=9948')).body.subjects;
    expect(company).toMatchObject({ displayName: 'Kestrelmoor Trading Ltd', registrationNumber: '99481736' });
    // A search's % and _ are letters, not wildcards.
    expect((await list('?kind=person&q=%25')).body.subjects).toEqual([]);
  });

  it('shows one workspace only', async () => {
    const { body } = await list('?kind=person&q=lena', api.keyB);
    expect(body.subjects).toHaveLength(1);
    expect(people).not.toContain(body.subjects[0]?.id);
  });

  it('refuses a cursor it did not write, and a limit out of range', async () => {
    const bad = await list('?cursor=not-a-cursor');
    expect(bad.status).toBe(400);
    expect((bad.body as unknown as { error: string }).error).toBe('invalid_cursor');
    expect((await list('?limit=500')).status).toBe(400);
    expect((await list('?kind=robot')).status).toBe(400);
  });
});
