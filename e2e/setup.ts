import { E2E_SETUP_TOKEN } from './settings.ts';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
// The checklist's own function, to show what a production server, with no sample data, would say.
import { assessReadiness } from '../packages/core/src/readiness.ts';
import type { ModelPlan } from '../packages/core/src/providers.ts';
import { expectAccessible } from './accessibility.ts';
import { fixture, maybeShot } from './helpers.ts';
import { importListFromConsole } from './lists.ts';

const CARD = '[data-testid="setup-card"]';

/**
 * Opens the cases page and waits until both the cases and what each check uses have loaded, the
 * two the card depends on, so a missing card means no card.
 */
async function casesWithReadiness(page: Page, { folded = false }: { folded?: boolean } = {}): Promise<void> {
  await page.goto('/cases');
  await expect(page.getByTestId('cases-page')).toHaveAttribute('data-readiness', 'read');
  await expect(page.getByTestId('cases-table')).toHaveAttribute('aria-busy', 'false');
  // A workspace with cases sees the card folded to its heading; the checks here read its rows.
  const toggle = page.getByTestId('setup-card-toggle');
  if (folded) await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  else if ((await toggle.count()) === 0) return;
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** The card and the parts of it a WCAG scan should see, at desktop and phone widths. */
async function expectCardAccessible(page: Page, who: string): Promise<void> {
  await expectAccessible(page, `setup card (${who})`, CARD);
  const { width, height } = page.viewportSize() ?? { width: 1440, height: 900 };
  await page.setViewportSize({ width: 390, height: 844 });
  await expectAccessible(page, `setup card (${who}, phone)`, CARD);
  await page.setViewportSize({ width, height });
}

/**
 * A new workspace has nothing to screen against. The cases page says so before any case is
 * opened, lists what each check uses and how to change it, and the New verification dialog warns
 * without stopping anyone. Providers says the lists are empty and links to where keys are made.
 */
async function expectSetupBeforeScreening(page: Page): Promise<void> {
  await casesWithReadiness(page);
  const card = page.getByTestId('setup-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Screening has no source yet');
  await expect(page.getByTestId('setup-check-screening')).toHaveAttribute('data-state', 'person');
  await expect(page.getByTestId('setup-check-state-screening')).toHaveText('Goes to a person');
  await expect(page.getByTestId('setup-check-screening')).toContainText(
    'id and name are needed; type, program, nationality and birth_year are optional.',
  );
  await expect(page.getByTestId('setup-check-action-screening')).toHaveAttribute('href', '/lists');
  // Documents with no machine-readable zone go to a person today, and the card says so.
  await expect(page.getByTestId('setup-check-other_documents')).toHaveAttribute('data-state', 'person');
  // A self-hosted server's own checks are the workspace's: nothing says an operator runs them.
  await expect(page.getByTestId('setup-check-source-documents')).toHaveText(
    'Read by the server, on this server',
  );
  await expectCardAccessible(page, 'admin');
  await maybeShot(page, '01a-setup-card-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '01b-setup-card-mobile.png');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByTestId('new-case-button').click();
  const warning = page.getByTestId('new-case-setup-warning');
  await expect(warning).toContainText('Screening has no source yet');
  await expect(page.getByTestId('new-case-setup-action-screening')).toHaveText('Import a list');
  await expectAccessible(page, 'new case warning', '[data-testid="new-case-setup-warning"]');
  await maybeShot(page, '01c-new-case-warning-desktop.png', { fullPage: false });
  // A development server's sample registers answer business cases, so only screening is warned of.
  await page.getByTestId('choose-kyb').click();
  await expect(page.getByTestId('new-case-setup-warning-registries')).toHaveCount(0);
  await expect(page.getByTestId('submit-new-case-button')).toBeEnabled();
  await page.getByTestId('close-new-case-modal').click();

  await page.goto('/providers');
  await expect(page.getByTestId('providers-lists-status')).toHaveText('Empty');
  const summary = page.getByTestId('providers-readiness');
  await expect(summary.getByTestId('setup-check-screening')).toHaveAttribute('data-state', 'person');
  await expect(summary.getByTestId('setup-check-registries')).toHaveAttribute('data-state', 'automatic');
  await expect(page.getByTestId('provider-link-opensanctions')).toHaveAttribute(
    'href',
    'https://www.opensanctions.org/account/',
  );
  await expect(page.getByTestId('provider-link-ollama')).toHaveText(/Download Ollama/);
  // OpenSanctions' hosted service needs a key, so it cannot be turned on without one.
  await expect(page.getByTestId('provider-switch-opensanctions')).toBeDisabled();
  await maybeShot(page, '01d-providers-summary-desktop.png', { fullPage: false });

  await registerWithoutItsKey(page);
  await asInProduction(page);

  // From the card, the screening action leads to the lists page.
  await casesWithReadiness(page);
  await page.getByTestId('setup-check-action-screening').click();
  await expect(page).toHaveURL(/\/lists$/);
}

/** Companies House turned on without a key is not asked, and a register that answers still says so. */
async function registerWithoutItsKey(page: Page): Promise<void> {
  const companiesHouse = (enabled: boolean) =>
    page.request.put('/api/v1/providers', {
      data: { family: 'registry', provider: 'uk-companies-house', enabled, settings: {} },
    });
  expect((await companiesHouse(true)).ok()).toBe(true);
  try {
    await casesWithReadiness(page);
    await expect(page.getByTestId('setup-check-registries')).toHaveAttribute('data-state', 'automatic');
    await expect(page.getByTestId('setup-check-registries')).toContainText(
      'UK Companies House is on but has no API key, so it is not asked.',
    );
    await expect(page.getByTestId('setup-check-action-registries')).toHaveAttribute(
      'href',
      '/providers#provider-uk-companies-house',
    );
    await expect(page.getByTestId('setup-check-key-registries')).toHaveAttribute(
      'href',
      'https://developer.company-information.service.gov.uk/manage-applications',
    );
    await page.getByTestId('setup-check-action-registries').click();
    await expect(page.getByTestId('provider-uk-companies-house')).toBeInViewport();
  } finally {
    expect((await companiesHouse(false)).ok()).toBe(true);
  }
}

interface ProvidersBody {
  configured: Array<{
    family: string;
    provider: string;
    enabled: boolean;
    hasCredentials: boolean;
    settings: Record<string, unknown>;
  }>;
  models: ModelPlan;
  sanctionsIndexCount: number;
  readiness: unknown;
}

/**
 * The e2e server runs in development, where sample registers and news answer. A production server
 * has neither until someone turns a source on: its card sends business cases' registers and the news
 * search to a person, and the New verification dialog warns of both for a business.
 */
async function asInProduction(page: Page): Promise<void> {
  await page.route('**/api/v1/providers', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as ProvidersBody;
    body.readiness = assessReadiness({
      providers: body.configured.map((row) => ({ ...row, hasKey: row.hasCredentials })),
      listEntries: body.sanctionsIndexCount,
      models: body.models,
      fixtures: false,
      deploymentMode: 'self_hosted',
      ipLocation: null,
    });
    await route.fulfill({ response, json: body });
  });
  try {
    await casesWithReadiness(page);
    for (const id of ['registries', 'news']) {
      await expect(page.getByTestId(`setup-check-${id}`)).toHaveAttribute('data-state', 'person');
    }
    await expect(page.getByTestId('setup-check-action-registries')).toHaveText(/Turn on a register/);
    await expect(page.getByTestId('setup-check-action-news')).toHaveText(/Turn on GDELT/);
    await expectAccessible(page, 'setup card (production)', CARD);
    await maybeShot(page, '01e-setup-card-production-desktop.png');

    await page.getByTestId('new-case-button').click();
    await page.getByTestId('choose-kyb').click();
    await expect(page.getByTestId('new-case-setup-warning-registries')).toContainText(
      'No company register is on',
    );
    await expect(page.getByTestId('new-case-setup-warning-screening')).toBeVisible();
    await expectAccessible(page, 'new case warning (business)', '[data-testid="new-case-setup-warning"]');
    await maybeShot(page, '01f-new-case-warning-business-desktop.png', { fullPage: false });
    await page.getByTestId('cancel-new-case-button').click();
  } finally {
    await page.unroute('**/api/v1/providers');
  }
}

/** Once a list is imported, screening has a source: the card and the warning go. */
async function expectSetupDoneOnceScreening(page: Page): Promise<void> {
  await casesWithReadiness(page);
  await expect(page.getByTestId('setup-card')).toHaveCount(0);
  await page.getByTestId('new-case-button').click();
  await expect(page.getByTestId('new-case-person-name')).toBeVisible();
  await expect(page.getByTestId('new-case-setup-warning')).toHaveCount(0);
  await page.getByTestId('close-new-case-modal').click();
  await page.goto('/providers');
  await expect(page.getByTestId('providers-lists-status')).toHaveText('In use');
  await expect(page.getByTestId('providers-readiness').getByTestId('setup-check-screening')).toHaveAttribute(
    'data-state',
    'automatic',
  );
}

/**
 * A member who is not an admin sees the same card, told to ask an admin rather than given links.
 * The owner turns on OpenSanctions' hosted service without a key for the moment, which leaves
 * screening with no usable source, and turns it off again whatever happens.
 */
export async function memberIsToldToAskAnAdmin(owner: Page, member: Page): Promise<void> {
  const openSanctions = (enabled: boolean) =>
    owner.request.put('/api/v1/providers', {
      data: { family: 'screening', provider: 'opensanctions', enabled, settings: {} },
    });
  expect((await openSanctions(true)).ok()).toBe(true);
  try {
    await casesWithReadiness(member, { folded: true });
    await expect(member.getByTestId('setup-card')).toBeVisible();
    await expect(member.getByTestId('setup-check-source-screening')).toHaveText(
      'OpenSanctions, with no API key',
    );
    await expect(member.getByTestId('setup-check-ask-admin-screening')).toHaveText(
      'Ask an admin of this workspace',
    );
    await expect(member.getByTestId('setup-check-action-screening')).toHaveCount(0);
    await expect(member.getByTestId('setup-check-key-screening')).toHaveCount(0);
    await expectCardAccessible(member, 'member');
    await maybeShot(member, '14j-setup-card-member-mobile.png');
  } finally {
    expect((await openSanctions(false)).ok()).toBe(true);
  }
  await casesWithReadiness(member);
  await expect(member.getByTestId('setup-card')).toHaveCount(0);
}

/**
 * In the cloud, a new workspace's card gives the server's own checks to the operator. A case
 * checked before screening has a source says, on its page, that screening did not run.
 */
export async function cloudWorkspaceSetsUpScreening(page: Page): Promise<void> {
  await casesWithReadiness(page);
  await expect(page.getByTestId('setup-card')).toBeVisible();
  for (const id of ['device', 'documents']) {
    await expect(page.getByTestId(`setup-check-source-${id}`)).toContainText(
      "run by this service's operator",
    );
    await expect(page.getByTestId(`setup-check-action-${id}`)).toHaveCount(0);
  }
  await maybeShot(page, 'cloud-setup-card-desktop.png');

  const created = await page.request.post('/api/v1/cases', {
    data: { subjectType: 'person', person: { fullName: 'Invented Applicant', nationality: 'UTO' } },
  });
  expect(created.status()).toBe(201);
  const { id, applicantToken } = (await created.json()) as { id: string; applicantToken: string };
  const applicantPath = `/api/applicant/${applicantToken}`;
  const flow = (await (await page.request.get(applicantPath)).json()) as {
    consent: { noticeSha256: string };
  };
  expect(
    (
      await page.request.post(`${applicantPath}/consent`, {
        data: { noticeSha256: flow.consent.noticeSha256 },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.post(`${applicantPath}/documents`, {
        multipart: {
          slot: 'id_front',
          file: {
            name: 'specimen-passport.jpg',
            mimeType: 'image/jpeg',
            buffer: readFileSync(fixture('specimen-passport-photo')),
          },
        },
      })
    ).status(),
  ).toBe(201);
  expect(
    (await page.request.post(`${applicantPath}/liveness`, { data: { camera: 'unavailable' } })).status(),
  ).toBe(201);
  expect(
    (
      await page.request.post(`${applicantPath}/questionnaire`, {
        data: {
          answers: {
            employment_status: 'employed',
            source_of_funds: ['salary'],
            expected_monthly_volume_usd: 1000,
            is_pep: false,
            us_tax_person: false,
          },
        },
      })
    ).ok(),
  ).toBe(true);
  expect((await page.request.post(`${applicantPath}/submit`, { data: {} })).ok()).toBe(true);

  await page.goto(`/cases/${id}`);
  const banner = page.getByTestId('case-not-set-up-sanctions_pep');
  await expect(banner).toContainText('Screening did not run: no screening source was ready');
  await expect(page.getByTestId('screening-empty')).toContainText('Screening is incomplete');
  await expect(page.getByTestId('case-not-set-up-link-sanctions_pep-lists')).toHaveAttribute(
    'href',
    '/lists',
  );
  await expect(page.getByTestId('case-not-set-up-link-sanctions_pep-opensanctions')).toHaveAttribute(
    'href',
    '/providers#provider-opensanctions',
  );
  await expectAccessible(page, 'case not set up', '[data-testid="case-not-set-up"]');
  await maybeShot(page, 'cloud-case-not-set-up-desktop.png', { fullPage: false });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, 'cloud-case-not-set-up-mobile.png', { fullPage: false });
  if (size) await page.setViewportSize(size);
}

/** The checklist before any screening source, the fixture sanctions list imported, then the checklist done. */
export async function screeningListCompletesSetup(page: Page): Promise<void> {
  await expectSetupBeforeScreening(page);
  await importListFromConsole(page, 'EU Consolidated Sanctions (Fixture)', [
    '1001,Daniel Reyes,individual,EU-FIXTURE-LIST,CO,1961',
  ]);
  await expectSetupDoneOnceScreening(page);
}

export async function claimWorkspace(page: Page): Promise<void> {
  // An unclaimed instance sends visitors to /setup; claiming needs the link from the server log.
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup/);
  await page.goto(`/setup?token=${E2E_SETUP_TOKEN}`);
  await maybeShot(page, '01-setup-desktop.png');

  await page.getByTestId('setup-workspace-input').fill('Acme Pay');
  await page.getByTestId('setup-name-input').fill('Maya Osei');
  await page.getByTestId('setup-email-input').fill('maya@example.com');
  await page.getByTestId('setup-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('setup-submit-button').click();

  await expect(page).toHaveURL(/\/cases/, { timeout: 15_000 });
  await expect(page.getByTestId('app-shell')).toBeVisible();
}
