import { describe, expect, it } from 'vitest';
import { isHostedOpenSanctions, planSources, type ProviderSetup } from '../src/index.ts';

const setup = (over: Partial<ProviderSetup> & Pick<ProviderSetup, 'family' | 'provider'>): ProviderSetup => ({
  enabled: true,
  hasKey: false,
  settings: {},
  ...over,
});

const openSanctions = (over: Partial<ProviderSetup> = {}) =>
  setup({ family: 'screening', provider: 'opensanctions', ...over });

describe('where each check gets its data', () => {
  it('drops Companies House without a key, keeps the keyless registers, and adds samples only in development', () => {
    const configs = [
      setup({ family: 'registry', provider: 'uk-companies-house' }),
      setup({ family: 'registry', provider: 'gleif' }),
      setup({ family: 'registry', provider: 'eu-vies-vat', enabled: false }),
      setup({ family: 'registry', provider: 'somewhere-else' }),
    ];
    expect(planSources(configs, { fixtures: false })).toMatchObject({
      registries: ['gleif'],
      registriesWithoutKey: ['uk-companies-house'],
    });
    expect(planSources(configs, { fixtures: true }).registries).toEqual(['gleif', 'fixture']);
    const withKey = configs.map((c) => (c.provider === 'uk-companies-house' ? { ...c, hasKey: true } : c));
    expect(planSources(withKey, { fixtures: false }).registries).toEqual(['uk-companies-house', 'gleif']);
  });

  it('screens with OpenSanctions in place of the lists once it is on, at the hosted service unless a server is named', () => {
    expect(planSources([], { fixtures: false }).screening).toEqual({ kind: 'lists' });
    expect(planSources([openSanctions({ enabled: false })], { fixtures: false }).screening).toEqual({
      kind: 'lists',
    });
    expect(planSources([openSanctions()], { fixtures: false }).screening).toEqual({
      kind: 'opensanctions',
      baseUrl: undefined,
      hosted: true,
      hasKey: false,
    });
    expect(
      planSources([openSanctions({ settings: { baseUrl: 'https://yente.example.com' } })], {
        fixtures: false,
      }).screening,
    ).toMatchObject({ hosted: false, baseUrl: 'https://yente.example.com' });
  });

  it('counts only the hosted address as the hosted service', () => {
    expect(isHostedOpenSanctions(undefined)).toBe(true);
    expect(isHostedOpenSanctions('https://api.opensanctions.org/')).toBe(true);
    expect(isHostedOpenSanctions('https://yente.example.com')).toBe(false);
  });

  it('searches news with GDELT when on, development samples otherwise, and nothing in production', () => {
    const gdelt = setup({ family: 'media', provider: 'gdelt-media' });
    expect(planSources([gdelt], { fixtures: true }).media).toBe('gdelt-media');
    expect(planSources([], { fixtures: true }).media).toBe('fixture');
    expect(planSources([{ ...gdelt, enabled: false }], { fixtures: false }).media).toBeNull();
  });
});
