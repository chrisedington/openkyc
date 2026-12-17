import { describe, expect, it } from 'vitest';
import {
  assessReadiness,
  planModels,
  readinessOf,
  type CheckState,
  type ProviderSetup,
  type ReadinessCheckId,
  type ReadinessInput,
} from '../src/index.ts';

const setup = (over: Partial<ProviderSetup> & Pick<ProviderSetup, 'family' | 'provider'>): ProviderSetup => ({
  enabled: true,
  hasKey: false,
  settings: {},
  ...over,
});

const input = (over: Partial<ReadinessInput> = {}): ReadinessInput => {
  const providers = over.providers ?? [];
  return {
    providers,
    listEntries: 0,
    models: planModels(providers),
    fixtures: false,
    deploymentMode: 'self_hosted',
    ipLocation: 'DB-IP Lite 2026-12',
    ...over,
  };
};

const check = (from: ReadinessInput, id: ReadinessCheckId) => {
  const found = readinessOf(assessReadiness(from), id);
  if (!found) throw new Error(`no ${id} check`);
  return found;
};

const openSanctions = (over: Partial<ProviderSetup> = {}) =>
  setup({ family: 'screening', provider: 'opensanctions', ...over });

describe('the setup checklist', () => {
  const cases: Array<{
    name: string;
    from: ReadinessInput;
    id: ReadinessCheckId;
    state: CheckState;
    page?: 'providers' | 'lists' | null;
    key?: boolean;
  }> = [
    {
      name: 'an empty list and OpenSanctions off',
      from: input(),
      id: 'screening',
      state: 'person',
      page: 'lists',
    },
    {
      name: 'a list with entries',
      from: input({ listEntries: 3 }),
      id: 'screening',
      state: 'automatic',
      page: null,
    },
    {
      name: 'OpenSanctions on, hosted, with no key, whatever the lists hold',
      from: input({ providers: [openSanctions()], listEntries: 3 }),
      id: 'screening',
      state: 'person',
      page: 'providers',
      key: true,
    },
    {
      name: 'OpenSanctions on, hosted, with a key',
      from: input({ providers: [openSanctions({ hasKey: true })] }),
      id: 'screening',
      state: 'automatic',
      page: null,
    },
    {
      name: 'OpenSanctions on, at a server of the workspace’s own, with no key',
      from: input({ providers: [openSanctions({ settings: { baseUrl: 'https://yente.example.com' } })] }),
      id: 'screening',
      state: 'automatic',
      page: null,
    },
    {
      name: 'no register on',
      from: input(),
      id: 'registries',
      state: 'person',
      page: 'providers',
    },
    {
      name: 'only Companies House on, with no key',
      from: input({ providers: [setup({ family: 'registry', provider: 'uk-companies-house' })] }),
      id: 'registries',
      state: 'person',
      page: 'providers',
      key: true,
    },
    {
      name: 'GLEIF on',
      from: input({ providers: [setup({ family: 'registry', provider: 'gleif' })] }),
      id: 'registries',
      state: 'automatic',
      page: null,
    },
    {
      name: 'development sample registers',
      from: input({ fixtures: true }),
      id: 'registries',
      state: 'automatic',
    },
    { name: 'no news source', from: input(), id: 'news', state: 'person', page: 'providers' },
    {
      name: 'GDELT on',
      from: input({ providers: [setup({ family: 'media', provider: 'gdelt-media' })] }),
      id: 'news',
      state: 'automatic',
      page: null,
    },
    { name: 'no model', from: input(), id: 'models', state: 'off', page: 'providers' },
    {
      name: 'a judging model with no key',
      from: input({
        providers: [setup({ family: 'model', provider: 'openrouter', settings: { judgeModelIds: ['a/b'] } })],
      }),
      id: 'models',
      state: 'person',
      page: 'providers',
      key: true,
    },
    {
      name: 'a judging model that can be asked',
      from: input({
        providers: [
          setup({ family: 'model', provider: 'ollama', settings: { judgeModelIds: ['llama3.2'] } }),
        ],
      }),
      id: 'models',
      state: 'automatic',
      page: null,
    },
    { name: 'the built-in device checks', from: input(), id: 'device', state: 'automatic', page: null },
    { name: 'documents with a zone', from: input(), id: 'documents', state: 'automatic', page: null },
    {
      name: 'proof of address and IDs without a zone',
      from: input({ listEntries: 5, fixtures: true }),
      id: 'other_documents',
      state: 'person',
      page: null,
    },
  ];

  it.each(cases)('$id: $name is $state', ({ from, id, state, page, key }) => {
    const found = check(from, id);
    expect(found.state).toBe(state);
    if (page !== undefined) expect(found.action?.page ?? null).toBe(page);
    if (key !== undefined) expect(Boolean(found.keyPage)).toBe(key);
  });

  it('counts a judging model that cannot be asked as one, never as the built-in rules', () => {
    const keyless = input({
      providers: [setup({ family: 'model', provider: 'openrouter', settings: { judgeModelIds: ['a/b'] } })],
    });
    expect(check(keyless, 'models').source).toBe('1 judging model and the built-in summary');
    expect(check(input(), 'models').source).toBe('Built-in rules');
  });

  it('lists every check once, in order', () => {
    expect(assessReadiness(input()).map((c) => c.id)).toEqual([
      'screening',
      'registries',
      'news',
      'records',
      'models',
      'device',
      'documents',
      'other_documents',
    ]);
  });

  it('says what a list file needs, from the columns the import reads', () => {
    expect(check(input(), 'screening').hint).toBe(
      'The import takes a CSV file whose first row names the columns: id and name are needed; type, program, nationality and birth_year are optional.',
    );
  });

  it('names Companies House when it is on without a key, beside the registers that run', () => {
    const found = check(
      input({
        providers: [
          setup({ family: 'registry', provider: 'uk-companies-house' }),
          setup({ family: 'registry', provider: 'france-annuaire' }),
        ],
      }),
      'registries',
    );
    expect(found.state).toBe('automatic');
    expect(found.reason).toContain('UK Companies House is on but has no API key');
    expect(found.reason).toContain('A company none of them covers goes to a person.');
    expect(found.keyPage?.url).toBe(
      'https://developer.company-information.service.gov.uk/manage-applications',
    );
  });

  it('never names a self-hosted server’s address, which only admins see', () => {
    const text = JSON.stringify(
      assessReadiness(
        input({ providers: [openSanctions({ settings: { baseUrl: 'https://yente.internal.example' } })] }),
      ),
    );
    expect(text).not.toContain('yente.internal');
  });

  it('gives the server’s own checks to the operator in the cloud, with nothing for the workspace to do', () => {
    const cloud = assessReadiness(input({ deploymentMode: 'cloud' }));
    const selfHosted = assessReadiness(input());
    for (const id of ['device', 'documents'] as const) {
      const there = readinessOf(cloud, id);
      expect(there).toMatchObject({ operator: true, action: null });
      expect(there?.source).toContain('operator');
      expect(there?.hint).toBeUndefined();
      expect(readinessOf(selfHosted, id)).toMatchObject({ operator: false });
    }
    expect(readinessOf(selfHosted, 'documents')?.hint).toContain('pnpm models:fetch');
    // A self-hosted server needs its reading models, so it does not say there is nothing to set up.
    expect(readinessOf(selfHosted, 'documents')?.reason).not.toContain('nothing to set up');
    expect(readinessOf(selfHosted, 'device')?.reason).toContain('There is nothing to set up.');
    expect(readinessOf(selfHosted, 'device')?.source).toBe(
      'Built-in checks and DB-IP Lite 2026-12, on this server',
    );
    // A server without the IP database still runs the device check, and says what it leaves out.
    const noDatabase = readinessOf(assessReadiness(input({ ipLocation: null })), 'device');
    expect(noDatabase).toMatchObject({ state: 'automatic', source: 'Built-in checks, on this server' });
    expect(noDatabase?.hint).toContain('pnpm ip-data:fetch, then restart the server');
    expect(noDatabase?.reason).not.toContain('nothing to set up');
    // What the workspace sets up stays the workspace's, in the cloud too.
    expect(readinessOf(cloud, 'screening')).toMatchObject({ operator: false, action: { page: 'lists' } });
  });
});
