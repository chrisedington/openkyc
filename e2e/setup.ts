import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';

const CARD = '[data-testid="setup-card"]';

/** Opens the cases page and waits for what each check uses, so a missing card means no card. */
async function casesWithReadiness(page: Page): Promise<void> {
  const loaded = page.waitForResponse((r) => r.url().endsWith('/api/v1/providers') && r.ok());
  await page.goto('/cases');
  await loaded;
  await expect(page.getByTestId('cases-table')).toBeVisible();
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
export async function expectSetupBeforeScreening(page: Page): Promise<void> {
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

  // From the card, the screening action leads to the lists page.
  await casesWithReadiness(page);
  await page.getByTestId('setup-check-action-screening').click();
  await expect(page).toHaveURL(/\/lists$/);
}

/** Once a list is imported, screening has a source: the card and the warning go. */
export async function expectSetupDoneOnceScreening(page: Page): Promise<void> {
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
    await casesWithReadiness(member);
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
  const { id } = (await created.json()) as { id: string };
  expect((await page.request.post(`/api/v1/cases/${id}/investigate`)).ok()).toBe(true);

  await page.goto(`/cases/${id}`);
  const banner = page.getByTestId('case-not-set-up-sanctions_pep');
  await expect(banner).toContainText('Screening did not run: no screening source was set up');
  await expect(page.getByTestId('case-not-set-up-link-sanctions_pep')).toHaveAttribute('href', '/lists');
  await expectAccessible(page, 'case not set up', '[data-testid="case-not-set-up"]');
  await maybeShot(page, 'cloud-case-not-set-up-desktop.png', { fullPage: false });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, 'cloud-case-not-set-up-mobile.png', { fullPage: false });
  if (size) await page.setViewportSize(size);
}
