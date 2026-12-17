import { isHostedOpenSanctions, trimmedSetting, type PlannedJudge } from './providers.ts';
import { DIDIT_RECORD_SERVICES } from './record-checks.ts';

const DIDIT_COUNTRIES = new Set(DIDIT_RECORD_SERVICES.map((s) => s.country)).size;

/** A page outside OpenKYC where a provider's key is made, or where it is installed. */
export interface ProviderLink {
  label: string;
  url: string;
}

/** A provider a workspace can turn on, as the Providers page lists it. */
export interface CatalogEntry {
  family: string;
  provider: string;
  name: string;
  costTier: 'free' | 'low_cost';
  requiresKey: boolean;
  description: string;
  /** Where its key is made, or for Ollama, where it is downloaded. */
  link?: ProviderLink;
  /** How the key is written, when it is more than one value. */
  /** The pattern is a string, so the entry reaches the console as JSON; matched without regard to case. */
  keyFormat?: { help: string; pattern: string; placeholder: string };
}

/**
 * The providers a workspace can turn on. Each link is the page the provider's own documentation
 * names as where a key is made; most ask the person to sign in first.
 */
export const PROVIDER_CATALOG: readonly CatalogEntry[] = [
  {
    family: 'registry',
    provider: 'uk-companies-house',
    name: 'UK Companies House',
    costTier: 'free',
    requiresKey: true,
    description:
      "The UK's official register: company profiles, officers and people with significant control.",
    link: {
      label: 'Get a key',
      url: 'https://developer.company-information.service.gov.uk/manage-applications',
    },
  },
  {
    family: 'registry',
    provider: 'gleif',
    name: 'GLEIF LEI register',
    costTier: 'free',
    requiresKey: false,
    description:
      'Looks up Legal Entity Identifiers and the parent companies they name, worldwide. No key needed.',
  },
  {
    family: 'registry',
    provider: 'france-annuaire',
    name: 'Annuaire des Entreprises (France)',
    costTier: 'free',
    requiresKey: false,
    description: "France's official register of companies by SIREN and SIRET. No key needed.",
  },
  {
    family: 'registry',
    provider: 'eu-vies-vat',
    name: 'EU VIES VAT check',
    costTier: 'free',
    requiresKey: false,
    description: 'Checks an EU VAT number with the official VIES service. No key needed.',
  },
  {
    family: 'screening',
    provider: 'local-sanctions',
    name: 'Your screening lists',
    costTier: 'free',
    requiresKey: false,
    description: 'The sanctions, PEP and watch lists your admins import. Used whenever OpenSanctions is off.',
  },
  {
    family: 'screening',
    provider: 'opensanctions',
    name: 'OpenSanctions',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      "Screens names against OpenSanctions' sanctions, PEP and watch lists through its hosted service, which needs an API key. While it is on, your own lists are not used.",
    link: { label: 'Get a key', url: 'https://www.opensanctions.org/account/' },
  },
  {
    family: 'media',
    provider: 'gdelt-media',
    name: 'GDELT news search',
    costTier: 'free',
    requiresKey: false,
    description:
      'Searches the free GDELT news index for reports about each person and business. No key needed.',
  },
  {
    family: 'identity_records',
    provider: 'didit',
    name: 'Didit record checks',
    costTier: 'low_cost',
    requiresKey: true,
    description: `Checks a person's details against government registers, credit bureaus and address and phone records in ${DIDIT_COUNTRIES} countries. Turn on each check you want: Didit bills each one it runs.`,
    link: { label: 'Get a key', url: 'https://business.didit.me' },
  },
  {
    family: 'identity_records',
    provider: 'verifynow',
    name: 'VerifyNow (South Africa)',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      "Checks a South African ID number against the Department of Home Affairs and compares the names and date of birth on record with the case's. VerifyNow bills each check it runs.",
    link: { label: 'Get a key', url: 'https://www.verifynow.co.za/api-docs' },
  },
  {
    family: 'identity_records',
    provider: 'twilio',
    name: 'Twilio Identity Match',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      "Checks a person's name, address and date of birth against the records their mobile carrier holds for their phone number. Twilio must approve the account for each country except the United States. Twilio bills each check it runs.",
    link: { label: 'Get a key', url: 'https://console.twilio.com/us1/account/keys-credentials/api-keys' },
    keyFormat: {
      help: 'An API key SID and its secret, as SID:secret. Stored encrypted. It is never shown again.',
      pattern: '^(AC|SK)[0-9a-f]{32}:\\S+$',
      placeholder: 'SK…:secret',
    },
  },
  {
    family: 'decision_model',
    provider: 'typesafe-jev',
    name: 'TypeSafe Jev',
    costTier: 'low_cost',
    requiresKey: true,
    description: 'A decision model that answers the judgment questions with calibrated probabilities.',
    link: { label: 'Get a key', url: 'https://console.typesafe.ai/keys' },
  },
  {
    family: 'model',
    provider: 'openrouter',
    name: 'OpenRouter',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      "Many vendors' models through one key. A model here can write reviewer summaries, judge, or both.",
    link: { label: 'Get a key', url: 'https://openrouter.ai/keys' },
  },
  {
    family: 'model',
    provider: 'vercel_ai_gateway',
    name: 'Vercel AI Gateway',
    costTier: 'low_cost',
    requiresKey: true,
    description:
      'OpenAI, Anthropic, Google and other models through one key. Can write summaries, judge, or both.',
    link: {
      label: 'Get a key',
      url: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys',
    },
  },
  {
    family: 'model',
    provider: 'ollama',
    name: 'Ollama',
    costTier: 'free',
    requiresKey: false,
    description: 'Open-weights models on a server you run. Case data goes only to that server.',
    link: { label: 'Download Ollama', url: 'https://ollama.com/download' },
  },
];

/** The catalogue entry for a provider, if it is one a workspace can turn on. */
export const catalogEntry = (provider: string): CatalogEntry | undefined =>
  PROVIDER_CATALOG.find((c) => c.provider === provider);

/** A provider's name as the Providers page shows it, or its id when it is not in the catalogue. */
export const providerName = (provider: string): string => catalogEntry(provider)?.name ?? provider;

/** A judge as a reviewer would name it: the model, and the provider it is reached through. */
export function judgeLabel(judge: PlannedJudge): string {
  if (judge.kind === 'jev') return providerName(judge.provider);
  if (judge.kind === 'text') return `${judge.modelId} via ${providerName(judge.provider)}`;
  const prefix = `judge:${judge.provider}:`;
  return judge.id.startsWith(prefix)
    ? `${judge.id.slice(prefix.length)} via ${providerName(judge.provider)}`
    : providerName(judge.provider);
}

/**
 * Whether a provider needs a saved key before it can be turned on. OpenSanctions' hosted service
 * does; a yente server of the workspace's own answers without one.
 */
export function keyNeededToTurnOn(entry: CatalogEntry, settings: Record<string, unknown> = {}): boolean {
  if (entry.provider !== 'opensanctions') return entry.requiresKey;
  // Read as the screening plan reads it, so an address of only spaces is the hosted service.
  return isHostedOpenSanctions(trimmedSetting(settings, 'baseUrl'));
}
