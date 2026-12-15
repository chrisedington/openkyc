import { describe, expect, it } from 'vitest';
import { parseOfficialSanctionsCsv, SanctionsCsvError } from '../src/index.ts';

const idOf = (list: string, row: string) =>
  parseOfficialSanctionsCsv(`id,name\n${row},Invented Person\n`, list).entries[0]?.id;

describe('reading a list file', () => {
  it('reads columns by their names, whatever their order, from a spreadsheet export', () => {
    const csv =
      '﻿Name,birth_year,ID,type,nationality\r\n' +
      '"Reyes, ""Danny"" Daniel",1961,7,individual,co\r\n' +
      'Invented Trading Co,,8,Entity,\r\n';
    const { entries, skippedRows } = parseOfficialSanctionsCsv(csv, 'Fixture List');
    expect(skippedRows).toEqual([]);
    expect(entries).toEqual([
      expect.objectContaining({
        id: 'Fixture%20List/7',
        primaryName: 'Reyes, "Danny" Daniel',
        entityType: 'person',
        birthYear: 1961,
        nationality: 'CO',
        programs: ['Fixture List'],
      }),
      expect.objectContaining({
        id: 'Fixture%20List/8',
        entityType: 'company',
        birthYear: undefined,
        nationality: undefined,
      }),
    ]);
  });

  it('reads a file saved with semicolons, and a quoted cell that runs over two lines', () => {
    const csv =
      'id;name;nationality\n1;"Invented Person\nalso known as Invented Alias";uto\n2;Invented Other;\n';
    const { entries, skippedRows } = parseOfficialSanctionsCsv(csv, 'L');
    expect(skippedRows).toEqual([]);
    expect(entries.map((e) => [e.primaryName, e.nationality])).toEqual([
      ['Invented Person\nalso known as Invented Alias', 'UTO'],
      ['Invented Other', undefined],
    ]);
  });

  it('keeps a quote inside an unquoted cell as written', () => {
    const { entries } = parseOfficialSanctionsCsv('id,name\n1,Invented "Danny" Person\n', 'L');
    expect(entries[0]?.primaryName).toBe('Invented "Danny" Person');
  });

  it('says which rows it left out for having no id or no name', () => {
    const csv = 'id,name\n1,Invented Person\n,No Id\n3,\n\n5,Another Invented Person\n';
    const { entries, skippedRows } = parseOfficialSanctionsCsv(csv, 'L');
    expect(entries.map((e) => e.primaryName)).toEqual(['Invented Person', 'Another Invented Person']);
    expect(skippedRows).toEqual([3, 4]);
  });

  it('refuses a file whose first row does not name an id and a name column', () => {
    expect(() => parseOfficialSanctionsCsv('1001,Invented Person,individual\n', 'L')).toThrow(
      SanctionsCsvError,
    );
    expect(() => parseOfficialSanctionsCsv('full_name,dob\nInvented Person,1961\n', 'L')).toThrow(
      'with at least id and name. Found: full_name, dob.',
    );
  });

  it('keeps two lists apart when both number their rows from 1, whatever the names hold', () => {
    expect(idOf('UN Consolidated', '1')).not.toBe(idOf('EU Consolidated', '1'));
    // A name and a row id must not add up to another list's entry.
    expect(idOf('a', '1/2')).not.toBe(idOf('a/1', '2'));
    expect(idOf('a', '1_2')).not.toBe(idOf('a_1', '2'));
  });
});
