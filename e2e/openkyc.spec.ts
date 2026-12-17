import { expect, test } from '@playwright/test';
import { aRefreshForAnotherCaseIsDropped, askAgainAndWithdraw, reviewPersonCase } from './case-review.ts';
import { contextWithCamera } from './camera.ts';
import { brandWorkspace, expectBrandedApplicantPage } from './branding.ts';
import { declineNotice, expectAccessible, expectAccessibleScreen, nextStep } from './accessibility.ts';
import { agreeToNotice, expectOptionalProofOfAddress, fixture, maybeShot, signIn } from './helpers.ts';
import {
  announcer,
  expectAnnouncerReady,
  recordAnnouncements,
  sendPhotoWith,
  unsteadyFaceHints,
} from './announcements.ts';
import { finishBusinessSteps, stayHereKeepsThePage } from './business-applicant.ts';
import { ownerConfirmsIdentity } from './step-up.ts';
import { inviteTeammate } from './team.ts';
import { expectEachModelsAnswer } from './consensus.ts';
import { applicantProblemsSayWhatToDo } from './applicant-problems.ts';
import { integrationMetadata, seeTheProperties } from './case-properties.ts';
import { declineAConfirmedMatch, declineWithAReason } from './decline-reason.ts';
import { SCAN_TIMEOUT_MS, everyConsolePageIsAccessible } from './console-accessibility.ts';
import { countsFollowTheWorkWithoutReload } from './live-counts.ts';
import { writeNotes } from './notes.ts';
import { traceSelfie } from './selfie-trace.ts';
import { openBusinessCase } from './kyb-case.ts';
import { searchPeople } from './directory.ts';
import { expectProviderSaveKeepsSettings } from './providers.ts';
import { expectResolvedInQueue, openMatchFromQueue } from './screening.ts';
import { checkWebhooks } from './webhooks.ts';
import { allowApiDeclines } from './policies.ts';
import { publishKeepsTheEditor } from './publishing.ts';
import { editorsWaitForSavedVersions } from './saved-versions.ts';
import { expectRetentionPage } from './retention.ts';
import { E2E_SETUP_TOKEN } from './settings.ts';
import { screeningListCompletesSetup } from './setup.ts';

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

    await screeningListCompletesSetup(page);
    // Before any case is open, so turning a model on for a moment changes no investigation.
    await expectProviderSaveKeepsSettings(page);

    await openBusinessCase(page, browser);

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
    // The test browser connects from this machine, an address with no public place.
    await expect(page.getByTestId('device-ip-location')).toHaveText('Private network');

    await page.getByTestId('trace-toggle').click();
    await expect(page.getByTestId('agent-trace-panel')).toBeVisible();
    await maybeShot(page, '06-agent-trace-desktop.png', { fullPage: false });

    // The possible match on Daniel Reyes waits in the screening queue, and needs a written reason.
    await openMatchFromQueue(page);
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
    await expectResolvedInQueue(page);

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

    // Reviewer notes, then the case's audit chain checked against its hashes.
    await writeNotes(page);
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
    // The longest journey: reading a passport on the server, a selfie, settings and a teammate joining.
    test.setTimeout(120_000);
    await page.goto('/login');
    await maybeShot(page, '08-login-desktop.png');
    await signIn(page);
    await maybeShot(page, '09-cases-list-desktop.png');
    await countsFollowTheWorkWithoutReload(page);

    // Create KYC case for Anna Maria Eriksson (ICAO specimen person)
    await page.getByTestId('new-case-button').click();
    await page.getByTestId('choose-kyc').click();
    await page.getByTestId('new-case-person-name').fill('Anna Maria Eriksson');
    await page.getByTestId('new-case-person-email').fill('anna.eriksson@example.com');
    await expect(page.getByTestId('new-case-person-nationality')).toHaveValue('');
    await page.getByTestId('new-case-person-nationality').fill('UTO');
    await page.getByTestId('submit-new-case-button').click();

    const kycUrl = (await page.getByTestId('created-applicant-url').textContent())?.trim() ?? '';
    expect(kycUrl).toContain('/verify/');

    // Opened on a computer, the flow offers the person's phone, and follows it from here.
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const desktopPage = await desktopCtx.newPage();
    await desktopPage.goto(kycUrl);
    // Before anything else: what the flow takes, the whole notice a tap away, and the agreement.
    await desktopPage.setViewportSize({ width: 390, height: 844 });
    await maybeShot(desktopPage, '10-00a-applicant-consent-phone.png');
    await desktopPage.setViewportSize({ width: 1440, height: 900 });
    await desktopPage.getByTestId('consent-details-toggle').click();
    await expect(desktopPage.getByTestId('consent-notice')).toContainText('biometric data');
    await agreeToNotice(desktopPage, '10-00-applicant-consent-desktop.png');
    const handoff = desktopPage.getByTestId('phone-handoff');
    await expect(handoff).toBeVisible();
    await expect(desktopPage.getByTestId('handoff-qr')).toBeVisible();
    await expect(desktopPage.getByTestId('handoff-step-id_document')).toHaveAttribute('data-done', 'false');
    await maybeShot(desktopPage, '10-0-applicant-handoff-desktop.png', { fullPage: false });
    const phoneUrl = (await handoff.getAttribute('data-handoff-link')) ?? '';
    expect(phoneUrl).toBe(`${kycUrl}?handoff=1`);

    // The phone, at 390x844, does the rest.
    const mobileCtx = await contextWithCamera(browser, { viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(phoneUrl);
    await expectAccessibleScreen(mobilePage, 'step-id-document', 'ID document');
    await expectAnnouncerReady(mobilePage);
    await maybeShot(mobilePage, '10-applicant-kyc-mobile.png');
    // The server reads the photo itself: the applicant sends nothing but the image. A screen reader
    // hears how it went, and focus stays on the button that sent it.
    await sendPhotoWith(mobilePage, 'capture-id_front-choose-file', fixture('specimen-passport-photo'));
    await expect(mobilePage.getByTestId('capture-id_front-done')).toBeVisible({ timeout: 30_000 });
    await expect(announcer(mobilePage)).toHaveText('Your passport photo page: looks good');
    await expect(mobilePage.getByTestId('capture-id_front-choose-file')).toBeFocused();
    await expectAccessible(mobilePage, 'ID document, read');
    await maybeShot(mobilePage, '10b-applicant-id-read-mobile.png');
    // The computer ticks the photo off as soon as the phone has sent it.
    await expect(desktopPage.getByTestId('handoff-step-id_document')).toHaveAttribute('data-done', 'true', {
      timeout: 15_000,
    });
    await expect(desktopPage.getByTestId('handoff-status')).toHaveText('Keep going on your phone');
    await expect(announcer(desktopPage)).toHaveText('Done on your phone: Photo of your ID');
    await maybeShot(desktopPage, '10-1-applicant-handoff-progress-desktop.png', { fullPage: false });
    // A reload on the phone, as after its camera app, picks up where the person was.
    await mobilePage.getByTestId('applicant-next-button').click();
    await mobilePage.reload();

    // Selfie: the fake camera plays an invented person looking straight, then turning each way.
    await expectAccessibleScreen(mobilePage, 'step-selfie', 'selfie');
    await maybeShot(mobilePage, '10c-applicant-selfie-intro-mobile.png');
    // Frames that lose the face for less than a second are not read out; two seconds of it is, once.
    const heard = await recordAnnouncements(mobilePage);
    await unsteadyFaceHints(mobilePage);
    const selfie = traceSelfie(mobilePage);
    await mobilePage.getByTestId('liveness-start').click();
    await expect(mobilePage.getByTestId('liveness-instruction')).toHaveText(/turn your head/, {
      timeout: 20_000,
    });
    await expect(announcer(mobilePage)).toContainText(/turn your head/);
    await maybeShot(mobilePage, '10d-applicant-selfie-camera-mobile.png');
    await expect(mobilePage.getByTestId('liveness-passed'))
      .toBeVisible({ timeout: 45_000 })
      .catch((error: unknown) => {
        throw new Error(`${String(error)}\n\nWhat the selfie step saw:\n${selfie.log()}`);
      })
      .finally(selfie.stop);
    expect((await heard()).filter((said) => said === 'We can’t see your face')).toHaveLength(1);
    await mobilePage.unroute('**/liveness/*/frames');
    // The start button has gone: focus waits on the step's heading, not the top of the page.
    await expect(announcer(mobilePage)).toHaveText('Selfie done. That’s all we need from the camera.');
    await expect(mobilePage.getByRole('heading', { level: 1 })).toBeFocused();
    await maybeShot(mobilePage, '10e-applicant-selfie-done-mobile.png');
    await nextStep(mobilePage, 'proof of address');
    await expect(announcer(mobilePage)).toHaveText('');

    await expectOptionalProofOfAddress(mobilePage);
    await nextStep(mobilePage, 'questionnaire');

    // Conditional questions: 'crypto' reveals its details, a public role (a second reviewer's case) its role.
    await expect(mobilePage.getByTestId('step-questionnaire')).toBeVisible();
    await mobilePage.getByTestId('q-field-employment_status').selectOption('employed');
    await mobilePage.getByTestId('q-opt-source_of_funds-crypto').click();
    await expect(mobilePage.getByTestId('q-field-crypto_details')).toBeVisible();
    await mobilePage.getByTestId('q-field-crypto_details').fill('ETH and USDC held on a regulated exchange');
    await mobilePage.getByTestId('q-field-expected_monthly_volume_usd').fill('15000');
    await mobilePage.getByTestId('q-bool-is_pep-true').click();
    await mobilePage.getByTestId('q-field-pep_role').fill('Member of an invented city council');
    await mobilePage.getByTestId('q-bool-us_tax_person-false').click();
    await nextStep(mobilePage, 'complete');

    await expect(mobilePage.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 20_000 });
    await expect(mobilePage.getByTestId('applicant-back-to-computer')).toBeVisible();
    await maybeShot(mobilePage, '10f-applicant-complete-mobile.png');
    await mobileCtx.close();
    // The computer, where the person started, finishes too.
    await expect(desktopPage.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 15_000 });
    await expect(desktopPage.getByTestId('applicant-back-to-computer')).toHaveCount(0);
    await maybeShot(desktopPage, '10-2-applicant-finished-desktop.png', { fullPage: false });
    await desktopCtx.close();

    const personCase = await reviewPersonCase(page);

    // Verify Flows & Questionnaires Builder
    await editorsWaitForSavedVersions(page);
    await expect(page.getByTestId('flows-page')).toBeVisible();
    await page.getByTestId('workflow-mode-advanced').click();
    await expect(page.getByTestId('workflow-advanced-graph')).toBeVisible();
    await page.getByTestId('add-workflow-branch').click();
    await page.getByTestId('publish-workflow-button').click();
    await expect(page.getByTestId('workflow-saved-banner-error')).toContainText('Confirm it is you');
    await expect(page.getByTestId('workflow-unpublished')).toBeVisible();
    await expect(page.getByTestId('step-up-password-input')).toBeVisible();
    await maybeShot(page, '11-flows-confirm-before-publish-desktop.png');
    await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
    await page.getByTestId('step-up-confirm-button').click();
    await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
    await page.getByTestId('publish-workflow-button').click();
    await expect(page.getByTestId('workflow-saved-banner')).toBeVisible();
    await maybeShot(page, '11-flows-builder-desktop.png');
    await publishKeepsTheEditor(page);

    await page.getByTestId('flows-tab-questionnaires').click();
    await expect(page.getByTestId('questionnaire-builder')).toBeVisible();
    await maybeShot(page, '12-questionnaire-builder-desktop.png');

    // Settings: step-up, an API key, then webhooks
    await ownerConfirmsIdentity(page);
    await brandWorkspace(page);

    await page.getByTestId('settings-tab-api_keys').click();
    await page.getByTestId('new-api-key-name').fill('CI Integration Key');
    await page.getByTestId('create-api-key-button').click();
    await expect(page.getByTestId('created-api-key-secret')).toBeVisible();
    await expect(page.getByTestId('created-api-key-secret')).toContainText('okyc_live_');

    await checkWebhooks(page);

    await inviteTeammate(page, browser, personCase);
    await askAgainAndWithdraw(page, personCase);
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
          metadata: integrationMetadata(baseURL),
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
    await declineNotice(applicant);
    await maybeShot(applicant, '19-0-applicant-consent-declined-mobile.png', { fullPage: false });
    await applicant.getByTestId('consent-reread').click();
    await agreeToNotice(applicant, '19-applicant-consent-mobile.png');
    await finishBusinessSteps(applicant);

    // The last screen offers the way back and counts down to it.
    await expect(applicant.getByTestId('applicant-return')).toHaveText(/Continue to/, { timeout: 20_000 });
    await expect(applicant.getByTestId('applicant-return-countdown')).toBeVisible();
    await expect(announcer(applicant)).toHaveText(
      /^Taking you back to .+ in 20 seconds\. Choose Stay here to stay on this page\.$/,
    );
    await maybeShot(applicant, '14-applicant-return-mobile.png');
    await applicant.waitForURL(/\/returned-from-kyc\?/, { timeout: 30_000 });
    const back = new URL(applicant.url());
    expect(back.searchParams.get('caseId')).toBe(created.id);
    expect(['processing', 'in_review', 'approved']).toContain(back.searchParams.get('status'));

    // The decision read gives the business its own references and no personal details.
    const decision = await page.request.get(`/api/v1/cases/${created.id}/decision`);
    const view = (await decision.json()) as { externalRef: string; metadata: Record<string, string> };
    expect(view).toMatchObject({ externalRef: 'acct_e2e_1', metadata: { accountId: 'acct_e2e_1' } });
    expect(JSON.stringify(view)).not.toContain('Kestrelmoor');
    await seeTheProperties(page, created.id);

    // Another applicant chooses to stay, and is not taken back.
    await stayHereKeepsThePage(browser, (await open()).applicantUrl);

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
    await expectAccessible(applicant, 'withdrawn');
    await expect(applicant.getByTestId('applicant-return-countdown')).toHaveCount(0);
    await maybeShot(applicant, '15-applicant-withdrawn-mobile.png');
    await mobileCtx.close();
  });

  test('4. An admin lets the business decline through the API, and the next case uses it', async ({
    page,
  }) => {
    await signIn(page);
    await allowApiDeclines(page);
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
    await aRefreshForAnotherCaseIsDropped(page);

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
    await searchPeople(page, stillOpen, closed);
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
    await expect(page.getByTestId('case-subject-erased')).toContainText('was removed on');
    await maybeShot(page, '20b-case-data-removed-desktop.png', { fullPage: false });
    await page.goto('/people');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId(`erase-subject-${stillOpen.subjectId}`).click();
    await maybeShot(page, '21-erase-blocked-mobile.png', { fullPage: false });
    await expectRetentionPage(page);
  });

  test('8. Two judging models answer a business case, and the case shows where they differ', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await expectEachModelsAnswer(page, browser);
  });

  test('9. An applicant on a phone meets a broken link, an unreadable photo and a refused camera', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await applicantProblemsSayWhatToDo(page, browser);
  });

  test('10. A reviewer declines a business case with what the applicant can be told, and only the general reason once a sanctions match is confirmed', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await declineWithAReason(page, browser);
    await declineAConfirmedMatch(page, browser);
  });

  test('11. Every page of the console passes the WCAG scan, at desktop and phone widths', async ({
    page,
  }) => {
    test.setTimeout(SCAN_TIMEOUT_MS);
    await signIn(page);
    await everyConsolePageIsAccessible(page);
  });
});
