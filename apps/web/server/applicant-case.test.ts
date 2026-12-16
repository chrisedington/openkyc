import { describe, expect, it, vi } from 'vitest';
import { evidence, tenantKeys, type DbRuntime, type TenantTx } from '@openkyc/db';
import { MAX_UPLOADS_PER_SLOT, storeApplicantEvidence, type ApplicantCase } from './applicant-case.ts';
import type { ServerConfig } from './config.ts';

describe('applicant document storage', () => {
  const save = async (uploaded: number) => {
    const putObject = vi.fn(async () => {});
    let evidenceQueries = 0;
    const tx = {
      execute: async () => {},
      select: () => ({
        from: (table: unknown) => ({
          where: () =>
            table === tenantKeys
              ? { limit: async () => [{ wrappedDek: 'wrapped' }] }
              : Promise.resolve([{ n: ++evidenceQueries === 1 ? uploaded : uploaded + 1 }]),
        }),
      }),
      insert: (table: unknown) => {
        expect(table).toBe(evidence);
        return { values: async () => {} };
      },
    } as unknown as TenantTx;
    const runtime = {
      crypto: {
        unwrapDek: () => Buffer.alloc(32),
        encryptBytes: () => Buffer.from('sealed'),
      },
    } as unknown as DbRuntime;
    const config = { storage: { putObject } } as unknown as Pick<ServerConfig, 'storage'>;
    const found = {
      id: 'case-specimen',
      tenantId: 'tenant-specimen',
      policySnapshot: { retention: { documentImagesDays: 90 } },
    } as ApplicantCase;
    const store = () =>
      storeApplicantEvidence(
        runtime,
        config,
        tx,
        found,
        {
          kind: 'corporate_document',
          title: 'Specimen company document',
          bytes: Buffer.from('%PDF-1.4\n%%EOF'),
          mimeType: 'application/pdf',
          sha256: 'fixture-hash',
        },
        { metadata: { slot: 'corporate_document' } },
      );
    return { store, putObject };
  };

  it('allows a retake below the limit', async () => {
    const { store, putObject } = await save(MAX_UPLOADS_PER_SLOT - 1);
    await expect(store()).resolves.toMatch(/^ev_/);
    expect(putObject).toHaveBeenCalledOnce();
  });

  it('refuses another copy of a document before storing it, at the limit', async () => {
    const { store, putObject } = await save(MAX_UPLOADS_PER_SLOT);
    await expect(store()).rejects.toMatchObject({ name: 'ApplicantDocumentLimitError' });
    expect(putObject).not.toHaveBeenCalled();
  });
});
