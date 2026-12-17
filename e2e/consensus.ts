import { expect, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';
import { openBusinessCase } from './kyb-case.ts';
import { AGREED_PERSON, STUB_JUDGES } from './model-stub.ts';

const judges = (enabled: boolean, judgeModelIds = [STUB_JUDGES.wary, STUB_JUDGES.calm]) => ({
  family: 'model',
  provider: 'ollama',
  enabled,
  settings: { judgeModelIds },
});

type PolicyConfig = { autoApprove: Record<string, unknown> } & Record<string, unknown>;

const publishPolicy = async (page: Page, config: PolicyConfig) => {
  const confirmed = await page.request.post('/api/security/confirm', {
    data: { method: 'password', password: 'OpenKycPassphrase2026!' },
  });
  expect(confirmed.ok()).toBe(true);
  expect((await page.request.post('/api/v1/policies', { data: config })).ok()).toBe(true);
};

/**
 * With the person policy asking for two judging models, dropping to one makes Providers say that
 * every case under it would wait for a person, and with two again the warning goes. Puts the policy
 * back as it was.
 */
async function providersWarnWhenAPolicyIsShortOfJudges(page: Page): Promise<void> {
  const listed = (await (await page.request.get('/api/v1/policies')).json()) as {
    policies: Array<{ slug: string; name: string; config: PolicyConfig }>;
  };
  const kyc = listed.policies.find((p) => p.slug === 'kyc-standard');
  if (!kyc) throw new Error('The workspace has no kyc-standard policy.');
  await publishPolicy(page, {
    ...kyc.config,
    autoApprove: { ...kyc.config.autoApprove, requireConsensus: true },
  });

  expect((await page.request.put('/api/v1/providers', { data: judges(true, [STUB_JUDGES.wary]) })).ok()).toBe(
    true,
  );
  await page.goto('/providers');
  const warning = page.getByTestId('model-plan-consensus-kyc-standard');
  await expect(warning).toContainText(
    `${kyc.name} approves on its own only when 2 or more models judge, and only 1 can. Until more can, every case under it waits for a person.`,
  );
  await expect(page.getByTestId('model-plan-consensus-link-kyc-standard')).toHaveAttribute(
    'href',
    '/policies',
  );
  await expectAccessible(page, 'providers with a policy short of judges', '[data-testid="model-plan"]');
  await warning.scrollIntoViewIfNeeded();
  await maybeShot(page, '27-providers-consensus-short-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await warning.scrollIntoViewIfNeeded();
  await maybeShot(page, '27b-providers-consensus-short-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  expect((await page.request.put('/api/v1/providers', { data: judges(true) })).ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId('model-plan-judges')).toContainText('2 models judge together');
  await expect(warning).toHaveCount(0);
  await publishPolicy(page, kyc.config);
}

const LIST = 'Invented watch list';

/**
 * Two Ollama models judge a business case, through the instance's Ollama address, where the suite's
 * stub answers: one wary, one calm. The case shows what each answered under each possible match:
 * they differ about Daniel Reyes and agree about Amara Okafor. The website cannot be read, so no
 * model is asked about the activity. Turns the models off and removes the list again.
 */
export async function expectEachModelsAnswer(page: Page, browser: Browser): Promise<void> {
  expect((await page.request.put('/api/v1/providers', { data: judges(true) })).ok()).toBe(true);
  const csv = ['id,name,type,program,nationality,birth_year', `2001,${AGREED_PERSON},individual,,NG,1970`];
  const imported = await page.request.post('/api/v1/sanctions/import', {
    data: { sourceList: LIST, csv: csv.join('\n') },
  });
  expect(imported.ok()).toBe(true);

  await page.goto('/cases');
  await openBusinessCase(page, browser, {
    website: 'https://kestrelmoor.invalid',
    activity: 'Wholesale logistics and industrial equipment distribution',
  });
  await page.getByTestId('open-created-case').click();
  await expect(page.getByTestId('agent-recommendation-card')).toBeVisible();

  // Every possible match goes to a person; the answers say how each model read it.
  const matches = page.locator('[data-testid^="possible-match-"]');
  const differ = matches.filter({ hasText: 'Daniel Reyes' }).locator('[data-testid^="model-answers-"]');
  await expect(differ).toHaveAttribute('data-agree', 'false');
  await expect(differ).toContainText('2 judging models differ · the most cautious answer counts');
  await expect(differ.getByRole('listitem').nth(0)).toContainText('judge-wary');
  await expect(differ.getByRole('listitem').nth(0)).toContainText('May be the same person');
  await expect(differ.getByRole('listitem').nth(1)).toContainText('judge-calm');
  await expect(differ.getByRole('listitem').nth(1)).toContainText('Likely not the same person');

  const agree = matches.filter({ hasText: AGREED_PERSON }).locator('[data-testid^="model-answers-"]');
  await expect(agree).toHaveAttribute('data-agree', 'true');
  await expect(agree).toContainText('2 judging models agree');
  await expect(agree.getByText('Likely not the same person')).toHaveCount(2);
  await matches.first().scrollIntoViewIfNeeded();
  await maybeShot(page, '08-match-model-answers-desktop.png', { fullPage: false });

  // Nothing was read from the website, so nothing was asked about it.
  await page.getByTestId('case-section-link-company').click();
  const companyChecks = page.getByTestId('company-checks');
  await expect(companyChecks).toContainText('Website could not be read');
  await expect(companyChecks.locator('[data-testid^="model-answers-"]')).toHaveCount(0);
  await maybeShot(page, '08b-activity-unread-desktop.png', { fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await matches.first().scrollIntoViewIfNeeded();
  await maybeShot(page, '08c-match-model-answers-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  // With two models set up to judge, the policy rule that asks for two or more is satisfied.
  await page.goto('/policies');
  const judging = page.getByTestId('policy-judging-models');
  await expect(judging).toHaveAttribute('data-enough', 'true');
  await expect(judging).toContainText('2 models can judge.');
  await expect(page.getByTestId('policy-judging-models-link')).toHaveCount(0);
  await judging.scrollIntoViewIfNeeded();
  await maybeShot(page, '08e-policy-consensus-two-models-desktop.png', { fullPage: false });
  await providersWarnWhenAPolicyIsShortOfJudges(page);

  expect((await page.request.put('/api/v1/providers', { data: judges(false) })).ok()).toBe(true);
  const removed = await page.request.delete(`/api/v1/sanctions/lists/${encodeURIComponent(LIST)}`);
  expect(removed.ok()).toBe(true);
}
