import { describe, expect, it } from 'vitest';
import {
  isHostedOpenSanctions,
  keyNeededToTurnOn,
  oneSetupPerProvider,
  planSources,
  PROVIDER_CATALOG,
  type ProviderSetup,
} from '../src/index.ts';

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

describe('whether a provider needs a key before it is turned on', () => {
  const entry = (provider: string) => {
    const found = PROVIDER_CATALOG.find((e) => e.provider === provider);
    if (!found) throw new Error(`No catalog entry for ${provider}.`);
    return found;
  };

  it('asks for a key for hosted OpenSanctions, but not for a yente server of the workspace', () => {
    expect(keyNeededToTurnOn(entry('opensanctions'))).toBe(true);
    expect(keyNeededToTurnOn(entry('opensanctions'), { baseUrl: 'https://api.opensanctions.org' })).toBe(
      true,
    );
    expect(keyNeededToTurnOn(entry('opensanctions'), { baseUrl: 'https://yente.example.com' })).toBe(false);
  });

  it('reads an address of only spaces as the hosted service, as the screening plan does', () => {
    expect(keyNeededToTurnOn(entry('opensanctions'), { baseUrl: '   ' })).toBe(true);
    expect(keyNeededToTurnOn(entry('opensanctions'), { baseUrl: ' https://yente.example.com ' })).toBe(false);
    expect(
      planSources([setup({ family: 'screening', provider: 'opensanctions', settings: { baseUrl: '   ' } })], {
        fixtures: false,
      }).screening,
    ).toMatchObject({ kind: 'opensanctions', hosted: true });
  });

  it('follows the catalog for every other provider', () => {
    expect(keyNeededToTurnOn(entry('uk-companies-house'), { baseUrl: 'https://yente.example.com' })).toBe(
      true,
    );
    expect(keyNeededToTurnOn(entry('gdelt-media'))).toBe(false);
  });
});

describe('two saved rows for one provider', () => {
  const house = (over: Partial<ProviderSetup>) =>
    setup({ family: 'registry', provider: 'uk-companies-house', ...over });

  it('counts the one turned on with a key, wherever it comes in the list', () => {
    const on = house({ enabled: true, hasKey: true });
    const stale = house({ enabled: false, hasKey: false });
    expect(oneSetupPerProvider([on, stale])).toEqual([on]);
    expect(oneSetupPerProvider([stale, on])).toEqual([on]);
    expect(planSources([on, stale], { fixtures: false }).registries).toEqual(['uk-companies-house']);
  });

  it('prefers a row turned on to one with only a key, and keeps the first of two alike', () => {
    const on = house({ enabled: true, hasKey: false });
    const keyed = house({ enabled: false, hasKey: true });
    expect(oneSetupPerProvider([keyed, on])).toEqual([on]);
    const first = house({ settings: { note: 'first' } });
    expect(oneSetupPerProvider([first, house({ settings: { note: 'second' } })])).toEqual([first]);
  });

  it('keeps one row for each provider', () => {
    const gleif = setup({ family: 'registry', provider: 'gleif' });
    expect(oneSetupPerProvider([gleif, house({}), house({})])).toHaveLength(2);
  });
});
