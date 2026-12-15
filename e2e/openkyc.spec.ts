import { expect, test } from '@playwright/test';
import { reviewPersonCase } from './case-review.ts';
import { brandWorkspace, expectBrandedApplicantPage } from './branding.ts';
import { agreeToNotice, fixture, maybeShot, signIn } from './helpers.ts';
import { inviteTeammate } from './team.ts';
import { E2E_SETUP_TOKEN } from './settings.ts';

test.describe.serial('OpenKYC full end-to-end platform journey', () => {
  test('1. First-owner setup claim -> sanctions CSV import -> KYB hosted flow -> recursive UBO & sanctions review -> approval -> audit chain', async ({
    page,
    browser,
  }) => {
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

    // Import fictional specimen sanctions CSV into the local Postgres watchlist via authenticated API
    const importRes = await page.request.post('/api/v1/sanctions/import', {
      data: {
        sourceList: 'EU Consolidated Sanctions (Fixture)',
        csv: 'id,name,type,program,nationality,birth_year\n1001,Daniel Reyes,individual,EU-FIXTURE-LIST,CO,1961\n',
      },
    });
    expect(importRes.ok()).toBe(true);

    // Create a KYB case for Kestrelmoor Trading Ltd (fixture 99481736 -> Vossmeer Holdings B.V.)
    await page.getByTestId('new-case-button').click();
    await expect(page.getByTestId('new-case-modal')).toBeVisible();
    await page.getByTestId('choose-kyb').click();
    await page.getByTestId('new-case-business-name').fill('Kestrelmoor Trading Ltd');
    await page.getByTestId('new-case-business-reg').fill('99481736');
    await page.getByTestId('new-case-business-jurisdiction').fill('GB');
    await page.getByTestId('submit-new-case-button').click();

    const applicantUrlEl = page.getByTestId('created-applicant-url');
    await expect(applicantUrlEl).toBeVisible();
    const kybApplicantUrl = (await applicantUrlEl.textContent())?.trim() ?? '';
    expect(kybApplicantUrl).toContain('/verify/');

    // Open hosted KYB applicant flow in a completely unauthenticated browser context
    const applicantCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const applicantPage = await applicantCtx.newPage();
    await applicantPage.goto(kybApplicantUrl);
    await expect(applicantPage.getByTestId('applicant-flow-page')).toBeVisible();
    await agreeToNotice(applicantPage);
    await expect(applicantPage.getByTestId('step-company-details')).toBeVisible();

    // Registry prefill lookup
    await applicantPage.getByTestId('applicant-registry-lookup').click();
    await applicantPage.getByTestId('applicant-next-button').click();

    // Ownership step
    await expect(applicantPage.getByTestId('step-ownership')).toBeVisible();
    await expect(applicantPage.getByText('Amara Okafor')).toBeVisible();
    await applicantPage.getByTestId('applicant-next-button').click();

    // Corporate document upload
    await expect(applicantPage.getByTestId('step-corp-docs')).toBeVisible();
    await applicantPage.getByTestId('capture-corporate_document-file-input').setInputFiles({
      name: 'certificate-of-incorporation.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% Fictional certificate for an invented company\n%%EOF\n'),
    });
    await expect(applicantPage.getByTestId('capture-corporate_document-done')).toBeVisible();
    await applicantPage.getByTestId('applicant-next-button').click();

    // KYB Questionnaire step
    await expect(applicantPage.getByTestId('step-questionnaire')).toBeVisible();
    await applicantPage.getByTestId('q-field-industry').selectOption('logistics');
    await applicantPage.getByTestId('q-field-operating_countries').fill('GB, NL, DE');
    await applicantPage.getByTestId('q-field-expected_annual_volume_usd').fill('250000');
    await applicantPage.getByTestId('q-bool-regulated_entity-false').click();
    await applicantPage.getByTestId('applicant-next-button').click();

    // Wait for completion screen
    await expect(applicantPage.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 20_000 });
    await applicantCtx.close();

    // Back to reviewer console -> open Kestrelmoor case
    await page.getByTestId('open-created-case').click();
    await expect(page.getByTestId('case-detail-page')).toBeVisible();
    await expect(page.getByTestId('case-subject-name')).toHaveText('Kestrelmoor Trading Ltd');
    await expect(page.getByTestId('agent-recommendation-card')).toBeVisible();
    await maybeShot(page, '02-kyb-case-overview-desktop.png');

    // A citation opens its source in place on the page, and opening it is recorded.
    await page.locator('[data-testid^="citation-"]').first().click();
    const source = page.locator('[data-testid^="evidence-detail-"]').first();
    await expect(source).toBeVisible();
    await expect(source).toContainText('recorded in the audit log');
    await expect(source).toContainText('99481736');
    await maybeShot(page, '03-source-inline-desktop.png', { fullPage: false });

    // The owners, resolved through the Dutch holding company, are one link away.
    await page.getByTestId('case-section-link-company').click();
    await expect(page.getByTestId('ownership-tree-panel')).toBeVisible();
    await expect(page.getByTestId('ownership-tree-panel')).toContainText('Vossmeer Holdings B.V.');
    await expect(page.getByTestId('ownership-tree-panel')).toContainText('Lotte de Vries');
    await maybeShot(page, '04-ownership-desktop.png', { fullPage: false });

    await page.getByTestId('case-section-link-device').click();
    await expect(page.getByTestId('device-ip-panel')).toBeVisible();

    await page.getByTestId('trace-toggle').click();
    await expect(page.getByTestId('agent-trace-panel')).toBeVisible();
    await maybeShot(page, '06-agent-trace-desktop.png', { fullPage: false });

    // The possible match on Daniel Reyes needs a written reason before it is set aside.
    await page.getByTestId('case-section-link-screening').click();
    const dismissBtn = page.locator('[data-testid^="dismiss-match-"]').first();
    await expect(dismissBtn).toBeVisible();
    await dismissBtn.click();
    const matchReason = page.locator('[data-testid^="match-reason-input-"]').first();
    await expect(matchReason).toBeFocused();
    await matchReason.fill('Different birth year and nationality from the list entry.');
    await maybeShot(page, '05-screening-resolve-desktop.png', { fullPage: false });
    await page.locator('[data-testid^="match-resolve-submit-"]').first().click();
    await expect(dismissBtn).toBeHidden({ timeout: 10_000 });
    await expect(page.getByTestId('case-section-screening')).toContainText('Not a match');

    // Deciding happens under the case header, with the case still in view.
    await page.keyboard.press('a');
    await expect(page.getByTestId('decision-composer')).toHaveAttribute('data-mode', 'approve');
    await expect(page.getByTestId('confirm-decision-button')).toBeDisabled();
    await page
      .getByTestId('decision-reason-input')
      .fill('Registry filing, recursive UBO ownership, and dismissed sanctions false positive verified.');
    await maybeShot(page, '07-decision-composer-desktop.png', { fullPage: false });
    await page.getByTestId('confirm-decision-button').click();
    await expect(page.getByTestId('decision-composer')).toBeHidden();
    await expect(page.getByTestId('case-banner-final')).toContainText('Approved');
    await expect(page.getByTestId('approve-case-button')).toBeHidden();

    // A reviewer note, then the case's audit chain checked against its hashes.
    await page
      .getByTestId('case-note-input')
      .fill('Confirmed Dutch holding company UBO Lotte de Vries at 30%.');
    await page.getByTestId('add-note-button').click();
    await expect(page.getByText('Confirmed Dutch holding company UBO Lotte de Vries at 30%.')).toBeVisible();
    await expect(page.getByTestId('case-section-activity')).toContainText('Decision recorded');
    await page.getByTestId('verify-case-chain-button').click();
    await expect(page.getByTestId('chain-verification-result')).toContainText('match their hashes');

    // The same page at phone width.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await maybeShot(page, '07b-case-detail-mobile.png');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('2. KYC applicant flow (passport photo read on the server, guided selfie, conditional questionnaire) + Flows + Settings security', async ({
    page,
    browser,
  }) => {
    await page.goto('/login');
    await maybeShot(page, '08-login-desktop.png');
    await signIn(page);
    await maybeShot(page, '09-cases-list-desktop.png');

    // Create KYC case for Anna Maria Eriksson (ICAO specimen person)
    await page.getByTestId('new-case-button').click();
    await page.getByTestId('choose-kyc').click();
    await page.getByTestId('new-case-person-name').fill('Anna Maria Eriksson');
    await page.getByTestId('new-case-person-email').fill('anna.eriksson@example.com');
    await page.getByTestId('new-case-person-nationality').fill('UTO');
    await page.getByTestId('submit-new-case-button').click();

    const kycUrl = (await page.getByTestId('created-applicant-url').textContent())?.trim() ?? '';
    expect(kycUrl).toContain('/verify/');

    // Opened on a computer, the flow offers the person's phone, and follows it from here.
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const desktopPage = await desktopCtx.newPage();
    await desktopPage.goto(kycUrl);
    // Before anything else: what the flow takes, why, and an agreement the person ticks themselves.
    await expect(desktopPage.getByTestId('consent-notice')).toContainText('biometric data');
    await desktopPage.setViewportSize({ width: 390, height: 844 });
    await maybeShot(desktopPage, '10-00a-applicant-consent-phone.png');
    await desktopPage.setViewportSize({ width: 1440, height: 900 });
    await agreeToNotice(desktopPage, '10-00-applicant-consent-desktop.png');
    const handoff = desktopPage.getByTestId('phone-handoff');
    await expect(handoff).toBeVisible();
    await expect(desktopPage.getByTestId('handoff-qr')).toBeVisible();
    await expect(desktopPage.getByTestId('handoff-step-id_document')).toHaveAttribute('data-done', 'false');
    await maybeShot(desktopPage, '10-0-applicant-handoff-desktop.png', { fullPage: false });
    const phoneUrl = (await handoff.getAttribute('data-handoff-link')) ?? '';
    expect(phoneUrl).toBe(`${kycUrl}?handoff=1`);

    // The phone, at 390x844, does the rest.
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      permissions: ['camera'],
    });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(phoneUrl);
    await expect(mobilePage.getByTestId('step-id-document')).toBeVisible();
    await maybeShot(mobilePage, '10-applicant-kyc-mobile.png');
    // The server reads the photo itself: the applicant sends nothing but the image.
    await mobilePage
      .getByTestId('capture-id_front-file-input')
      .setInputFiles(fixture('specimen-passport-photo'));
    await expect(mobilePage.getByTestId('capture-id_front-done')).toBeVisible({ timeout: 30_000 });
    await maybeShot(mobilePage, '10b-applicant-id-read-mobile.png');
    // The computer ticks the photo off as soon as the phone has sent it.
    await expect(desktopPage.getByTestId('handoff-step-id_document')).toHaveAttribute('data-done', 'true', {
      timeout: 15_000,
    });
    await expect(desktopPage.getByTestId('handoff-status')).toHaveText('Keep going on your phone');
    await maybeShot(desktopPage, '10-1-applicant-handoff-progress-desktop.png', { fullPage: false });
    // A reload on the phone, as after its camera app, picks up where the person was.
    await mobilePage.getByTestId('applicant-next-button').click();
    await mobilePage.reload();

    // Selfie: the fake camera plays an invented person looking straight, then turning each way.
    await expect(mobilePage.getByTestId('step-selfie')).toBeVisible();
    await maybeShot(mobilePage, '10c-applicant-selfie-intro-mobile.png');
    await mobilePage.getByTestId('liveness-start').click();
    await expect(mobilePage.getByTestId('liveness-instruction')).toHaveText(/turn your head/, {
      timeout: 20_000,
    });
    await maybeShot(mobilePage, '10d-applicant-selfie-camera-mobile.png');
    await expect(mobilePage.getByTestId('liveness-passed')).toBeVisible({ timeout: 45_000 });
    await maybeShot(mobilePage, '10e-applicant-selfie-done-mobile.png');
    await mobilePage.getByTestId('applicant-next-button').click();

    // Proof of address is optional in the starter workflow.
    await expect(mobilePage.getByTestId('step-poa')).toBeVisible();
    await expect(mobilePage.getByTestId('applicant-next-button')).toHaveText(/Skip for now/);
    await mobilePage.getByTestId('applicant-next-button').click();

    // Dynamic conditional questionnaire: selecting 'crypto' must reveal conditional 'crypto_details' field!
    await expect(mobilePage.getByTestId('step-questionnaire')).toBeVisible();
    await mobilePage.getByTestId('q-field-employment_status').selectOption('employed');
    await mobilePage.getByTestId('q-opt-source_of_funds-crypto').click();
    await expect(mobilePage.getByTestId('q-field-crypto_details')).toBeVisible();
    await mobilePage.getByTestId('q-field-crypto_details').fill('ETH and USDC held on a regulated exchange');
    await mobilePage.getByTestId('q-field-expected_monthly_volume_usd').fill('15000');
    await mobilePage.getByTestId('q-bool-is_pep-false').click();
    await mobilePage.getByTestId('q-bool-us_tax_person-false').click();
    await mobilePage.getByTestId('applicant-next-button').click();

    await expect(mobilePage.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 20_000 });
    await expect(mobilePage.getByTestId('applicant-back-to-computer')).toBeVisible();
    await maybeShot(mobilePage, '10f-applicant-complete-mobile.png');
    await mobileCtx.close();
    // The computer, where the person started, finishes too.
    await expect(desktopPage.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 15_000 });
    await expect(desktopPage.getByTestId('applicant-back-to-computer')).toHaveCount(0);
    await maybeShot(desktopPage, '10-2-applicant-finished-desktop.png', { fullPage: false });
    await desktopCtx.close();

    await reviewPersonCase(page);

    // Verify Flows & Questionnaires Builder
    await page.goto('/flows');
    await expect(page.getByTestId('flows-page')).toBeVisible();
    await page.getByTestId('workflow-mode-advanced').click();
    await expect(page.getByTestId('workflow-advanced-graph')).toBeVisible();
    await page.getByTestId('add-workflow-branch').click();
    await page.getByTestId('publish-workflow-button').click();
    await expect(page.getByTestId('workflow-saved-banner')).toBeVisible();
    await maybeShot(page, '11-flows-builder-desktop.png');

    await page.getByTestId('flows-tab-questionnaires').click();
    await expect(page.getByTestId('questionnaire-builder')).toBeVisible();
    await maybeShot(page, '12-questionnaire-builder-desktop.png');

    // Settings: Step-up confirmation -> create API key -> SSRF webhook guard
    await page.goto('/settings');
    await expect(page.getByTestId('settings-page')).toBeVisible();
    await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
    await page.getByTestId('step-up-confirm-button').click();
    await expect(page.getByText('Identity confirmed for the next 5 minutes.')).toBeVisible();
    await maybeShot(page, '13-settings-security-desktop.png');
    await brandWorkspace(page);

    await page.getByTestId('settings-tab-api_keys').click();
    await page.getByTestId('new-api-key-name').fill('CI Integration Key');
    await page.getByTestId('create-api-key-button').click();
    await expect(page.getByTestId('created-api-key-secret')).toBeVisible();
    await expect(page.getByTestId('created-api-key-secret')).toContainText('okyc_live_');

    // Webhooks tab: attempting AWS metadata SSRF URL must be rejected
    await page.getByTestId('settings-tab-webhooks').click();
    await page.getByTestId('new-webhook-url').fill('http://169.254.169.254/latest/meta-data');
    await page.getByTestId('create-webhook-button').click();
    await expect(page.getByText(/Blocked|private|loopback/i)).toBeVisible();

    await inviteTeammate(page, browser);
  });

  test('3. A case opened by an integration sends the applicant back, and a withdrawn link says so', async ({
    page,
    browser,
    baseURL,
  }) => {
    await signIn(page);
    const returnUrl = new URL('/returned-from-kyc', baseURL).toString();
    const open = async () => {
      const res = await page.request.post('/api/v1/cases', {
        data: {
          subjectType: 'business',
          business: {
            legalName: 'Kestrelmoor Trading Ltd',
            registrationNumber: '99481736',
            jurisdiction: 'GB',
          },
          externalRef: 'acct_e2e_1',
          returnUrl,
          metadata: { accountId: 'acct_e2e_1' },
        },
      });
      expect(res.status()).toBe(201);
      return (await res.json()) as { id: string; applicantUrl: string; status: string };
    };

    const created = await open();
    expect(created.status).toBe('awaiting_applicant');

    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const applicant = await mobileCtx.newPage();
    await applicant.goto(created.applicantUrl);
    await expectBrandedApplicantPage(applicant);
    // Saying no first sends nothing, and the notice is still there to come back to.
    await applicant.getByTestId('consent-decline').click();
    await expect(applicant.getByTestId('consent-declined')).toContainText('Nothing has been sent');
    await maybeShot(applicant, '19-0-applicant-consent-declined-mobile.png', { fullPage: false });
    await applicant.getByTestId('consent-reread').click();
    await agreeToNotice(applicant, '19-applicant-consent-mobile.png');
    await applicant.getByTestId('applicant-registry-lookup').click();
    await applicant.getByTestId('applicant-next-button').click();
    await expect(applicant.getByTestId('step-ownership')).toBeVisible();
    await applicant.getByTestId('applicant-next-button').click();
    await applicant.getByTestId('capture-corporate_document-file-input').setInputFiles({
      name: 'certificate-of-incorporation.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% Fictional certificate for an invented company\n%%EOF\n'),
    });
    await expect(applicant.getByTestId('capture-corporate_document-done')).toBeVisible();
    await applicant.getByTestId('applicant-next-button').click();
    await applicant.getByTestId('q-field-industry').selectOption('logistics');
    await applicant.getByTestId('q-field-operating_countries').fill('GB, NL');
    await applicant.getByTestId('q-field-expected_annual_volume_usd').fill('250000');
    await applicant.getByTestId('q-bool-regulated_entity-false').click();
    await applicant.getByTestId('applicant-next-button').click();

    // The last screen offers the way back and counts down to it.
    await expect(applicant.getByTestId('applicant-return')).toHaveText(/Continue to/, { timeout: 20_000 });
    await expect(applicant.getByTestId('applicant-return-countdown')).toBeVisible();
    await maybeShot(applicant, '14-applicant-return-mobile.png');
    await applicant.waitForURL(/\/returned-from-kyc\?/, { timeout: 15_000 });
    const back = new URL(applicant.url());
    expect(back.searchParams.get('caseId')).toBe(created.id);
    expect(['processing', 'in_review', 'approved']).toContain(back.searchParams.get('status'));

    // The decision read gives the business its own references and no personal details.
    const decision = await page.request.get(`/api/v1/cases/${created.id}/decision`);
    const view = (await decision.json()) as { externalRef: string; metadata: Record<string, string> };
    expect(view).toMatchObject({ externalRef: 'acct_e2e_1', metadata: { accountId: 'acct_e2e_1' } });
    expect(JSON.stringify(view)).not.toContain('Kestrelmoor');

    // A withdrawn link explains itself instead of thanking the applicant.
    const withdrawn = await open();
    const withdraw = await page.request.post(`/api/v1/cases/${withdrawn.id}/withdraw`, {
      data: { reason: 'The business started a new application.' },
    });
    expect(withdraw.ok()).toBe(true);
    await applicant.goto(withdrawn.applicantUrl);
    await expect(applicant.getByTestId('applicant-complete-screen')).toHaveAttribute(
      'data-state',
      'withdrawn',
    );
    await expect(applicant.getByText('This verification was cancelled')).toBeVisible();
    await expect(applicant.getByTestId('applicant-return-countdown')).toHaveCount(0);
    await maybeShot(applicant, '15-applicant-withdrawn-mobile.png');
    await mobileCtx.close();
  });

  test('4. An admin lets the business decline through the API, and the policy keeps it', async ({ page }) => {
    await signIn(page);
    await page.goto('/policies');
    await expect(page.getByTestId('policies-page')).toBeVisible();
    const declines = page.getByTestId('policy-api-decisions');
    const approvals = page.getByTestId('policy-api-approvals');
    await expect(declines).not.toBeChecked();
    // Approving through the API is a second choice, open only once declines are allowed.
    await expect(approvals).toBeDisabled();
    await declines.check();
    await expect(approvals).toBeEnabled();
    await expect(approvals).not.toBeChecked();
    await page.getByTestId('publish-policy-button').click();
    await expect(page.getByText(/Published .* v\d+/)).toBeVisible();
    await maybeShot(page, '16-policy-api-decisions-desktop.png');

    await page.reload();
    await expect(page.getByTestId('policy-api-decisions')).toBeChecked();
    await expect(page.getByTestId('policy-api-approvals')).not.toBeChecked();
  });

  test('5. A workspace with more cases than fit on a page shows them a page at a time', async ({ page }) => {
    await signIn(page);
    const before = (await (await page.request.get('/api/v1/cases?limit=200')).json()) as { cases: unknown[] };
    for (let i = before.cases.length; i < 55; i++) {
      const res = await page.request.post('/api/v1/cases', {
        data: { subjectType: 'person', person: { fullName: `Invented Applicant ${i}`, nationality: 'UTO' } },
      });
      expect(res.status()).toBe(201);
    }

    await page.goto('/cases');
    const rows = page.locator('[data-testid^="case-row-"]');
    await expect(rows).toHaveCount(50);
    await page.getByTestId('cases-load-more').scrollIntoViewIfNeeded();
    await maybeShot(page, '17-cases-show-more-desktop.png');
    await page.getByTestId('cases-load-more').click();
    await expect(rows).toHaveCount(55);
    await expect(page.getByTestId('cases-load-more')).toHaveCount(0);

    // The high-risk queue holds open cases only: the decided ones need no one.
    await page.goto('/cases?queue=high_risk');
    await expect(page.getByRole('heading', { name: 'High risk' })).toBeVisible();
    await maybeShot(page, '17a-cases-high-risk-desktop.png');
  });

  test('6. The audit log of a workspace with many cases verifies as intact', async ({ page }) => {
    await signIn(page);
    await page.goto('/audit');
    await page.getByTestId('verify-global-audit-button').click();
    const result = page.getByTestId('audit-verify-banner');
    await expect(result).toContainText('match their hashes');
    await expect(result).toContainText(/in \d+ chains/);
    await maybeShot(page, '18-audit-verified-desktop.png');
  });

  test('7. An admin erases a person whose cases are closed, and is told why one with an open case cannot be', async ({
    page,
  }) => {
    await signIn(page);
    const open = async (fullName: string) => {
      const res = await page.request.post('/api/v1/cases', {
        data: { subjectType: 'person', person: { fullName, nationality: 'UTO', dateOfBirth: '1974-08-12' } },
      });
      expect(res.status()).toBe(201);
      return (await res.json()) as { id: string; subjectId: string };
    };
    const stillOpen = await open('Invented Waiting Applicant');
    const closed = await open('Anna Maria Eriksson');
    const withdrawn = await page.request.post(`/api/v1/cases/${closed.id}/withdraw`, {
      data: { reason: 'The applicant asked to stop.' },
    });
    expect(withdrawn.ok()).toBe(true);

    await page.goto('/people');
    await page.getByTestId(`erase-subject-${stillOpen.subjectId}`).click();
    await expect(page.getByTestId('erase-blocked')).toContainText('1 open case');
    await page.getByTestId('erase-cancel').click();

    const row = page.getByTestId(`subject-row-${closed.subjectId}`);
    await expect(row).toContainText('Anna Maria Eriksson');
    await page.getByTestId(`erase-subject-${closed.subjectId}`).click();
    await expect(page.getByTestId('erase-confirm-button')).toBeDisabled();
    await page.getByTestId('erase-reason-input').fill('The person asked us to delete their data.');
    await page.getByTestId('erase-password-input').fill('OpenKycPassphrase2026!');
    await maybeShot(page, '19-erase-form-desktop.png', { fullPage: false });
    await page.getByTestId('erase-confirm-button').click();

    await expect(page.getByTestId('erase-success')).toContainText('Anna Maria Eriksson');
    await expect(row.getByTestId('subject-erased')).toBeVisible();
    await expect(page.getByTestId(`erase-subject-${closed.subjectId}`)).toHaveCount(0);
    await maybeShot(page, '20-erased-desktop.png', { fullPage: false });

    const detail = (await (await page.request.get(`/api/v1/cases/${closed.id}`)).json()) as {
      subject: { displayName: string };
      case: { state: string };
    };
    expect(detail.subject.displayName).not.toContain('Eriksson');
    expect(detail.case.state).toBe('withdrawn');
    await page.goto(`/cases/${closed.id}`);
    await expect(page.getByTestId('case-subject-erased')).toBeVisible();
    await page.goto('/people');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId(`erase-subject-${stillOpen.subjectId}`).click();
    await maybeShot(page, '21-erase-blocked-mobile.png', { fullPage: false });
  });
});
