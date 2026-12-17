import { catalogEntry, judgeLabel, providerName, type ProviderLink } from './provider-catalog.ts';
import {
  planSources,
  type ModelPlan,
  type PlannedJudge,
  type ProviderSetup,
  type RegistryProvider,
  type SourcePlan,
} from './providers.ts';
import { countryCode } from './countries.ts';
import { RECORD_SOURCE_KIND_LABELS } from './record-checks.ts';
import { REQUIRED_SANCTIONS_CSV_COLUMNS, SANCTIONS_CSV_COLUMNS } from './sanctions-lists.ts';
import type { DeploymentMode } from './types.ts';

/** The checks the setup checklist describes, in the order it lists them. */
export const READINESS_CHECKS = [
  'screening',
  'registries',
  'news',
  'records',
  'models',
  'device',
  'documents',
  'other_documents',
] as const;
export type ReadinessCheckId = (typeof READINESS_CHECKS)[number];

/**
 * - `automatic`: a source answers the check.
 * - `person`: the check cannot answer, so the case goes to a person for it.
 * - `off`: nothing is set up, and the built-in fallback answers.
 */
export type CheckState = 'automatic' | 'person' | 'off';

/** The page of the console where an admin changes a check, and the provider row to land on. */
export interface ReadinessAction {
  page: 'providers' | 'lists';
  label: string;
  provider?: string;
}

export interface CheckReadiness {
  id: ReadinessCheckId;
  label: string;
  state: CheckState;
  /** What the check uses now, in a few words. */
  source: string;
  reason: string;
  /** Null when nothing needs doing, or when nothing the workspace does would change it. */
  action: ReadinessAction | null;
  /** Where the key the action needs is made. */
  keyPage?: ProviderLink;
  /** What the action needs, such as the columns a list file takes. */
  hint?: string;
  /** Business cases only. */
  businessOnly: boolean;
  /** Part of the server, which the operator of a cloud service runs: nothing for a workspace to do. */
  operator: boolean;
}

export interface ReadinessInput {
  providers: readonly ProviderSetup[];
  /** Entries in the workspace's own screening lists. */
  listEntries: number;
  models: ModelPlan;
  /** Development's stand-in registry and news data, as the investigation's options allow it. */
  fixtures: boolean;
  deploymentMode: DeploymentMode;
  /** The IP location database's edition, such as DB-IP Lite 2026-12, or null when none is installed. */
  ipLocation: string | null;
}

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

const sentence = (items: readonly string[]): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

const capitalised = (text: string) => text.replace(/^./, (c) => c.toUpperCase());

const providersPage = (label: string, provider?: string): ReadinessAction => ({
  page: 'providers',
  label,
  ...(provider ? { provider } : {}),
});

/** What a list file needs, from the columns the import reads. */
export const LIST_IMPORT_HINT = `The import takes a CSV file whose first row names the columns: ${sentence(
  REQUIRED_SANCTIONS_CSV_COLUMNS,
)} are needed; ${sentence(
  SANCTIONS_CSV_COLUMNS.filter((c) => !(REQUIRED_SANCTIONS_CSV_COLUMNS as readonly string[]).includes(c)),
)} are optional.`;

function screening(plan: SourcePlan, listEntries: number): CheckReadiness {
  const base = { id: 'screening', label: 'Screening', businessOnly: false, operator: false } as const;
  const notUsed = 'Your own screening lists are not used while it is on.';
  if (plan.screening.kind === 'opensanctions') {
    if (!plan.screening.hosted) {
      return {
        ...base,
        state: 'automatic',
        source: 'OpenSanctions, on your own server',
        reason: `Every name in a case is checked against your own OpenSanctions server. ${notUsed}`,
        action: null,
      };
    }
    if (plan.screening.hasKey) {
      return {
        ...base,
        state: 'automatic',
        source: 'OpenSanctions',
        reason: `Every name in a case is checked against OpenSanctions' hosted lists. ${notUsed}`,
        action: null,
      };
    }
    return {
      ...base,
      state: 'person',
      source: 'OpenSanctions, with no API key',
      reason: `OpenSanctions' hosted service needs an API key, and none is saved, so screening does not run and every case goes to a person. ${notUsed}`,
      action: providersPage('Add the OpenSanctions key', 'opensanctions'),
      keyPage: catalogEntry('opensanctions')?.link,
    };
  }
  if (listEntries > 0) {
    return {
      ...base,
      state: 'automatic',
      source: `Your screening lists, ${plural(listEntries, 'entry', 'entries')}`,
      reason: 'Every name in a case is checked against the lists your admins imported.',
      action: null,
    };
  }
  return {
    ...base,
    state: 'person',
    source: 'Nothing to screen against',
    reason:
      'No list has been imported and OpenSanctions is off, so screening does not run and every case goes to a person. Import a list, or turn on OpenSanctions with an API key.',
    action: { page: 'lists', label: 'Import a list' },
    hint: LIST_IMPORT_HINT,
  };
}

function registries(plan: SourcePlan): CheckReadiness {
  const base = {
    id: 'registries',
    label: 'Company registers',
    businessOnly: true,
    operator: false,
  } as const;
  const real = plan.registries.filter((r): r is RegistryProvider => r !== 'fixture');
  const samples = plan.registries.includes('fixture');
  const names = [
    ...real.map(providerName),
    ...(samples ? ['invented sample records (development only)'] : []),
  ];
  const [missingKey] = plan.registriesWithoutKey;
  const unusable = missingKey
    ? ` ${providerName(missingKey)} is on but has no API key, so it is not asked.`
    : '';
  const fix: Pick<CheckReadiness, 'action' | 'keyPage'> | null = missingKey
    ? {
        action: providersPage(`Add the ${providerName(missingKey)} key`, missingKey),
        keyPage: catalogEntry(missingKey)?.link,
      }
    : null;

  if (names.length === 0) {
    return {
      ...base,
      state: 'person',
      source: 'None',
      reason: `No company register is on, so each business case's register check goes to a person.${unusable} GLEIF, the French register and the EU VAT check need no key.`,
      ...(fix ?? { action: providersPage('Turn on a register') }),
    };
  }
  // GLEIF, like the sample records, answers for a company registered anywhere.
  const elsewhere =
    real.includes('gleif') || samples ? '' : ' A company none of them covers goes to a person.';
  return {
    ...base,
    state: 'automatic',
    source: capitalised(sentence(names)),
    reason: `Business cases are looked up in ${sentence(names)}.${elsewhere}${unusable}`,
    ...(fix ?? { action: null }),
  };
}

function news(plan: SourcePlan): CheckReadiness {
  const base = { id: 'news', label: 'News', businessOnly: false, operator: false } as const;
  if (plan.media === 'gdelt-media') {
    return {
      ...base,
      state: 'automatic',
      source: providerName('gdelt-media'),
      reason: 'Reports about each person and business are found and judged for whether they are about them.',
      action: null,
    };
  }
  if (plan.media === 'fixture') {
    return {
      ...base,
      state: 'automatic',
      source: 'Invented sample news (development only)',
      reason: 'This server runs in development, so invented articles stand in for a news search.',
      action: providersPage('Turn on GDELT', 'gdelt-media'),
    };
  }
  return {
    ...base,
    state: 'person',
    source: 'None',
    reason:
      'No news source is on. A case whose policy asks for a news search, as the standard business policy does, goes to a person. GDELT needs no key.',
    action: providersPage('Turn on GDELT', 'gdelt-media'),
  };
}

const countryName = (alpha3: string): string => {
  const code = countryCode(alpha3);
  try {
    return (code && new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code)) || alpha3;
  } catch {
    return alpha3;
  }
};

function records(plan: SourcePlan): CheckReadiness {
  const base = { id: 'records', label: 'Record checks', businessOnly: false, operator: false } as const;
  const asked = plan.records.flatMap((r) => r.services);
  if (asked.length > 0) {
    const countries = new Set(asked.map((s) => s.country)).size;
    return {
      ...base,
      state: 'automatic',
      source: plan.records.map((r) => providerName(r.provider)).join(', '),
      reason: `${plural(asked.length, 'check is', 'checks are')} on, in ${plural(countries, 'country', 'countries')}. A flow that includes the records check sends each person's details to the checks for their country.`,
      // Shown whatever the state: a double charge is easy to miss in a list of switches.
      ...(plan.recordOverlaps.length > 0
        ? {
            hint: plan.recordOverlaps
              .map(
                (o) =>
                  `${countryName(o.country)}: the same kind of record (${RECORD_SOURCE_KIND_LABELS[o.kind].replace(/^./, (c) => c.toLowerCase())}) is checked by ${sentence(o.providers.map(providerName))}, and each bills for it. Turn one off unless you want both.`,
              )
              .join(' '),
          }
        : {}),
      action: providersPage('Choose record checks', plan.records[0]?.provider),
    };
  }
  const [notReady] = plan.recordsNotReady;
  if (notReady?.why === 'no_key') {
    return {
      ...base,
      state: 'person',
      source: `${providerName(notReady.provider)}, with no API key`,
      reason:
        'A record provider is on without its API key, so a flow that includes the records check sends every case to a person.',
      action: providersPage(`Add the ${providerName(notReady.provider)} key`, notReady.provider),
      keyPage: catalogEntry(notReady.provider)?.link,
    };
  }
  if (notReady?.why === 'no_checks') {
    return {
      ...base,
      state: 'person',
      source: `${providerName(notReady.provider)}, with no checks on`,
      reason:
        'A record provider is on, but none of its checks is. Turn on the checks for the countries your applicants come from.',
      action: providersPage('Choose record checks', notReady.provider),
    };
  }
  return {
    ...base,
    state: 'off',
    source: 'None',
    reason:
      "Optional. A record check confirms a person's details against government registers, credit bureaus and address records in their country, for a fee per check. Flows run it only once you add the records check to them.",
    action: providersPage('Set up record checks', 'didit'),
  };
}

function models(plan: ModelPlan): CheckReadiness {
  const base = {
    id: 'models',
    label: 'Judging and summaries',
    businessOnly: false,
    operator: false,
  } as const;
  const first = plan.judges.find(
    (j): j is Extract<PlannedJudge, { kind: 'unavailable' }> => j.kind === 'unavailable',
  );
  const judging = plan.judges.filter((j) => j.kind !== 'unavailable').map(judgeLabel);
  const summary = plan.summary ? `${plan.summary.modelId} via ${providerName(plan.summary.provider)}` : null;
  // Every model set to judge counts, one that cannot be asked too: the built-in rules judge only when none is set.
  const configured = plan.judges.length;
  const source = capitalised(
    `${configured === 0 ? 'built-in rules' : plural(configured, 'judging model', 'judging models')} and ${
      summary ? 'a summary model' : 'the built-in summary'
    }`,
  );
  const judges =
    judging.length === 0
      ? 'The built-in rules make the judgments, such as whether a screening hit is the same person'
      : judging.length === 1
        ? `${judging[0]} makes the judgments`
        : `${sentence(judging)} judge together, and the most cautious answer counts`;
  const writer = summary
    ? `${summary} writes the reviewer summaries`
    : 'a built-in summary describes each case';

  if (first) {
    return {
      ...base,
      state: 'person',
      source,
      reason: `${judgeLabel(first)} cannot be asked: ${first.why}. Until that is fixed, every check that needs a judgment goes to a person.`,
      action: providersPage('Fix the models', first.provider),
      keyPage: catalogEntry(first.provider)?.link,
    };
  }
  if (judging.length === 0 && !summary) {
    return {
      ...base,
      state: 'off',
      source: 'Built-in rules',
      reason: `${judges}, and ${writer}. A model is optional.`,
      action: providersPage('Choose a model'),
    };
  }
  return { ...base, state: 'automatic', source, reason: `${judges}, and ${writer}.`, action: null };
}

/** A check run by the server itself: the workspace's own in a self-hosted install, the operator's in the cloud. */
function serverCheck(
  cloud: boolean,
  check: Pick<CheckReadiness, 'id' | 'label' | 'reason'> & { source: string; hint?: string },
): CheckReadiness {
  return {
    id: check.id,
    label: check.label,
    state: 'automatic',
    businessOnly: false,
    operator: cloud,
    source: cloud ? `${check.source}, run by this service's operator` : `${check.source}, on this server`,
    // Where the server needs something, the hint says what, so it does not also say there is nothing.
    reason: cloud
      ? `${check.reason} This service's operator runs it: there is nothing to set up.`
      : check.hint
        ? check.reason
        : `${check.reason} There is nothing to set up.`,
    action: null,
    ...(check.hint && !cloud ? { hint: check.hint } : {}),
  };
}

/**
 * What each check uses in a workspace, and whether it answers or sends the case to a person. Built
 * from `planSources` and `planModels`, the functions the investigation builds its adapters from, so
 * the checklist says what will run.
 */
export function assessReadiness(input: ReadinessInput): CheckReadiness[] {
  const plan = planSources(input.providers, { fixtures: input.fixtures });
  const cloud = input.deploymentMode === 'cloud';
  return [
    screening(plan, input.listEntries),
    registries(plan),
    news(plan),
    records(plan),
    models(input.models),
    serverCheck(cloud, {
      id: 'device',
      label: 'Device and network',
      source: input.ipLocation ? `Built-in checks and ${input.ipLocation}` : 'Built-in checks',
      reason: input.ipLocation
        ? 'The browser, the device and the network address are checked for automation, private networks and reuse across cases, and the address is placed on a map. Nothing is sent to another service.'
        : 'The browser, the device and the network address are checked for automation, private networks and reuse across cases.',
      ...(input.ipLocation
        ? {}
        : {
            hint: "Without an IP location database, the network address is not placed and its distance from the applicant's country is not measured. Run pnpm ip-data:fetch, then restart the server.",
          }),
    }),
    serverCheck(cloud, {
      id: 'documents',
      label: 'Passports and ID cards with a machine-readable zone',
      source: 'Read by the server',
      reason:
        'The machine-readable zone and any ID barcode are read, the photo is checked for clarity, and the portrait is found. Nothing is sent to another service.',
      hint: 'The Docker image includes the models that read them. Outside it, run pnpm models:fetch once, or these documents go to a person.',
    }),
    {
      id: 'other_documents',
      label: 'Proof of address, and IDs without a machine-readable zone',
      businessOnly: false,
      operator: false,
      state: 'person',
      source: 'A person, with what the server reads first',
      reason:
        "A proof of address sent as a PDF is read on the server, and the case says whether it states the applicant's name, the address the business sent and a recent date. A person confirms it, unless the policy counts that reading as a pass. A photo or scan is checked by a person. On an ID card with a barcode and no machine-readable zone, the barcode is read and its ID number compared with the application, and a person still checks the front and the portrait.",
      action: null,
    },
  ];
}

/** One check's readiness. Every list `assessReadiness` returns holds each check once. */
export function readinessOf(
  checks: readonly CheckReadiness[],
  id: ReadinessCheckId,
): CheckReadiness | undefined {
  return checks.find((c) => c.id === id);
}
