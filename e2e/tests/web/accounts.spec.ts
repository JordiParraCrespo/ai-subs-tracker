import { expect, test } from '@playwright/test';
import { API_URL } from '../../playwright.config';
import { syncTwoAccounts } from '../../support/accounts';
import { provisionedUser, reloadFromServer, signInAs } from '../../support/web';

/**
 * The ResetOwl screens over what a desktop collector synced. Every check reads
 * back from the API: the data arrives through `POST /accounts/sync`, the same
 * route the desktop app uses.
 */

test('the overview prices the plans the providers reported', async ({ page }) => {
  const { user, api } = await provisionedUser('overview');
  expect((await syncTwoAccounts(api)).ok()).toBe(true);
  await signInAs(page, user);

  // Ultra ($200, the renamed Max 20x) + Plus ($20).
  await expect(
    page.getByRole('heading', { name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible();
  await expect(page.getByText('$220', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Use Codex · Plus before it resets/ })).toBeVisible();

  await api.dispose();
});

test('tokenmaxx picks the headroom that expires first and switches to it', async ({ page }) => {
  const { user, api } = await provisionedUser('tokenmaxx');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/tokenmaxx');
  // Codex Plus resets in hours with most of its week left: use it or lose it.
  await expect(page.getByText('Use next')).toBeVisible();
  await expect(page.getByText('Codex · Plus').first()).toBeVisible();
  // Both windows are labelled apart, and the queue says how many of the
  // tracked accounts it ranks, so none drops out unexplained.
  await expect(page.getByText('Used this week').first()).toBeVisible();
  await expect(page.getByText('Used this session').first()).toBeVisible();
  await expect(page.getByText('Ranking 2 of 2 accounts')).toBeVisible();
  await expect(page.getByText('Not in the queue')).toHaveCount(0);
  await page.getByRole('button', { name: 'Switch to it' }).click();
  await expect(page.getByRole('button', { name: 'In use' })).toBeVisible();

  // The switch came back from the server, and only for that account.
  await reloadFromServer(page);
  await page.goto('/accounts/codex');
  await expect(page.getByText('In use').first()).toBeVisible();
  await page.goto('/accounts/claude-code');
  await expect(page.getByRole('button', { name: 'Use', exact: true }).first()).toBeVisible();

  await api.dispose();
});

test('an account can be renamed and priced', async ({ page }) => {
  const { user, api } = await provisionedUser('accountedit');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  // The Claude Code page holds the one Claude login, work@example.com.
  await page.goto('/accounts/claude-code');
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByLabel('Name').fill('Work');
  await page.getByLabel('Monthly price (USD)').fill('180');
  await page.getByRole('button', { name: 'Save' }).click();

  await reloadFromServer(page);
  await page.goto('/accounts');
  await expect(page.getByText('Work', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('$180').first()).toBeVisible();

  await api.dispose();
});

test('a plan’s weekly cap on one model shows on its provider page, not the list', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('modelcap');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  // The Claude login reports Fable's own weekly cap beside the all-models one.
  await page.goto('/accounts/claude-code');
  await expect(page.getByText('All models', { exact: true })).toBeVisible();
  await expect(page.getByText('Fable', { exact: true })).toBeVisible();
  await expect(page.getByText('18% used', { exact: true })).toBeVisible();
  await page.goto('/accounts');
  await expect(page.getByText('Showing 2 of 2 accounts')).toBeVisible();
  await expect(page.getByText('Fable', { exact: true })).toHaveCount(0);

  await api.dispose();
});

test('usage shows tokens by model at API prices', async ({ page }) => {
  const { user, api } = await provisionedUser('usage');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/usage?days=7');
  await expect(page.getByRole('heading', { name: 'Usage & tokens' })).toBeVisible();
  await expect(page.getByText('Claude Opus 5.5')).toBeVisible();

  await api.dispose();
});

test('people are humans, each holding the accounts named for them', async ({ page }) => {
  const { user, api } = await provisionedUser('people');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/people');
  await expect(page.getByRole('heading', { name: 'People', level: 1 })).toBeVisible();
  // Two logins with two emails, and nobody else named: one person, the owner.
  await expect(page.getByText('Showing 1 of 1 people')).toBeVisible();
  await page.getByText('You · 2 accounts').click();
  await expect(page.getByText('work@example.com', { exact: true })).toBeVisible();
  await expect(page.getByText('home@example.com', { exact: true })).toBeVisible();
  await expect(page.getByText('Claude Code · Ultra')).toBeVisible();

  // Giving one account to someone else makes them a person of their own.
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByLabel('Used by').fill('Ana');
  await page.getByRole('button', { name: 'Save' }).click();

  await reloadFromServer(page);
  await page.goto('/people');
  await expect(page.getByText('Showing 2 of 2 people')).toBeVisible();
  await expect(page.getByText('Ana', { exact: true })).toBeVisible();

  await api.dispose();
});

test('a renewal day puts the plan on the renewals calendar', async ({ page }) => {
  const { user, api } = await provisionedUser('renewals');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/renewals');
  // Claude Code's login reports no billing day, so its plan starts unscheduled.
  await expect(page.getByText('No renewal day yet')).toBeVisible();
  await page.getByRole('button', { name: 'Set day' }).first().click();
  await page.getByLabel('Renews on day of month').fill('28');
  await page.getByRole('button', { name: 'Save' }).click();

  await reloadFromServer(page);
  await expect(page.getByRole('heading', { name: 'Next 30 days' })).toBeVisible();
  await expect(page.locator('.ds-cal__event').first()).toBeVisible();

  await api.dispose();
});

test('a calendar day puts a plan on it, or adds a subscription that bills on it', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('renewalday');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/renewals');
  const days = page.getByRole('button', { name: /^Add a subscription on / });
  // The 15th: Claude Code's plan is waiting for a day, so the dialog offers it.
  await days.nth(14).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: /^Renews on .*15/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Put here' }).click();
  await expect(page.getByText('No renewal day yet')).toHaveCount(0);

  await reloadFromServer(page);
  await page.goto('/renewals');
  // Both plans are on the calendar now, one row each.
  await expect(page.locator('.ds-cal__event')).toHaveCount(2);

  // No plan waits for a day now: a click is Add subscription, with the day filled in.
  await days.nth(19).click();
  await expect(dialog.getByRole('heading', { name: 'Add subscription' })).toBeVisible();
  await dialog.getByRole('button', { name: /^ZA Z\.AI\b/ }).click();
  await expect(dialog.getByLabel('Renews on day of month')).toHaveValue('20');

  await api.dispose();
});

test('a day clicked before the accounts arrive still offers the plan waiting for one', async ({
  page,
}) => {
  // Regression: the dialog decided on an empty list while the accounts were
  // loading, and offered Add subscription instead of the waiting plan.
  const { user, api } = await provisionedUser('renewalslow');
  await syncTwoAccounts(api);
  await signInAs(page, user);
  await page.route(/\/v1\/accounts(\?|$)/, async (route) => {
    await new Promise((done) => setTimeout(done, 2000));
    await route.continue();
  });

  await page.goto('/renewals');
  await page
    .getByRole('button', { name: /^Add a subscription on / })
    .nth(14)
    .click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: /^Renews on .*15/ }),
  ).toBeVisible();

  await api.dispose();
});

test('a day clicked when the account list fails still opens Add subscription', async ({ page }) => {
  const { user, api } = await provisionedUser('renewalfail');
  await signInAs(page, user);
  // Regression: waiting for the list to decide left a failed list deciding
  // nothing, so the click rendered no dialog at all.
  await page.evaluate(() => localStorage.clear());
  await page.route(/\/api\/v1\/accounts(\?.*)?$/, (route) =>
    route.fulfill({ status: 500, body: '{}', contentType: 'application/problem+json' }),
  );
  await page.goto('/renewals');
  await page
    .getByRole('button', { name: /^Add a subscription on / })
    .nth(14)
    .click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Add subscription' }),
  ).toBeVisible({ timeout: 20_000 });

  await api.dispose();
});

test('a billing day the Codex login reports is on the calendar, and the person can override it', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('renewalreported');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/renewals');
  const upcoming = page.getByRole('button', { name: /Codex · Plus/ });
  await expect(upcoming).toContainText(/Day from Codex · /);
  // Only Claude Code is still waiting for a day.
  await expect(page.getByRole('button', { name: 'Set day' })).toHaveCount(1);

  // The reported day is a suggestion: the field stays empty and says where it came from.
  await upcoming.click();
  const day = page.getByLabel('Renews on day of month');
  await expect(day).toHaveValue('');
  await expect(day).toHaveAttribute('placeholder', /as your Codex login reports/);
  await day.fill('28');
  await page.getByRole('button', { name: 'Save' }).click();

  await reloadFromServer(page);
  await page.goto('/renewals');
  await expect(page.getByText(/Day from Codex/)).toHaveCount(0);

  await api.dispose();
});

test('in a browser, adding a subscription says the desktop app signs it in', async ({ page }) => {
  const { user, api } = await provisionedUser('addbrowser');
  await signInAs(page, user);
  // A slow account list. Regression: the button was offered while the list
  // loaded, and the empty state that replaced the page then unmounted the
  // dialog it had opened. It failed only when CI was loaded enough to be slow.
  // Without the persisted query cache, so the page really waits for the list.
  await page.evaluate(() => localStorage.clear());
  await page.route(/\/api\/v1\/accounts(\?.*)?$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const listed = page.waitForResponse(/\/api\/v1\/accounts(\?.*)?$/);
  await page.goto('/accounts');

  await page.getByRole('button', { name: 'Add subscription' }).first().click();
  // The dialog must still be open once the list has arrived.
  await listed;
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add subscription' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Codex/ })).toBeVisible();
  await dialog.getByRole('button', { name: /Claude Code/ }).click();
  await expect(dialog.getByRole('heading', { name: 'Add it from the desktop app' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog.getByRole('heading', { name: 'Add subscription' })).toBeVisible();

  await api.dispose();
});

test('a Z.AI Coding Plan is added by hand and its usage recorded', async ({ page }) => {
  const { user, api } = await provisionedUser('zaiadd');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  // Works in a browser too: there is nothing to sign in to on the machine.
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Add subscription' }).click();
  await page.getByRole('button', { name: /^ZA Z\.AI\b/ }).click();
  await expect(page.getByText('No API key needed')).toBeVisible();

  // Pro has no published price, so the form asks for the one paid.
  await page.getByLabel('Name', { exact: true }).fill('GLM side project');
  await page.locator('#add-manual-account-plan').click();
  await page.getByRole('option', { name: /^Pro/ }).click();
  await expect(page.getByText('No list price is published for this tier')).toBeVisible();
  await page.getByLabel('Monthly price (USD)').fill('72');
  await page.getByLabel('Renews on day of month').fill('9');
  await page.getByRole('button', { name: 'Add subscription' }).last().click();
  await expect(page.getByText('Subscription added')).toBeVisible();

  await reloadFromServer(page);
  await page.goto('/accounts/zai');
  await expect(page.getByText('GLM side project').first()).toBeVisible();
  // No terminal switch for a plan with no login on the machine.
  await expect(page.getByRole('button', { name: 'Use', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByLabel('Weekly allowance used (%)').fill('35');
  await page.getByRole('button', { name: 'Record', exact: true }).last().click();
  await expect(page.getByText('Usage recorded')).toBeVisible();

  await reloadFromServer(page);
  await page.goto('/accounts');
  await expect(page.getByText('Z.AI · Pro').first()).toBeVisible();
  await expect(page.getByText('$72').first()).toBeVisible();
  await expect(page.getByText('recorded by you').first()).toBeVisible();

  await api.dispose();
});

test('a Google AI Ultra plan is added by hand at its list price, with no key to give', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('geminiadd');
  await syncTwoAccounts(api);
  await signInAs(page, user);

  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Add subscription' }).click();
  await page.getByRole('button', { name: /^GA Google AI\b/ }).click();
  await expect(page.getByText('Add a Google AI plan')).toBeVisible();
  // Its reader is Antigravity CLI on the computer, so there is no key to mention.
  await expect(page.getByText('No API key needed')).toHaveCount(0);

  await page.getByLabel('Name', { exact: true }).fill('Gemini work');
  await page.locator('#add-manual-account-plan').click();
  await page.getByRole('option', { name: /^Ultra 20x/ }).click();
  await expect(page.getByPlaceholder('List price: $200')).toBeVisible();
  await page.getByRole('button', { name: 'Add subscription' }).last().click();
  await expect(page.getByText('Subscription added')).toBeVisible();

  await reloadFromServer(page);
  await page.goto('/accounts/gemini');
  await expect(page.getByText('read it automatically in the desktop app')).toBeVisible();
  await expect(page.getByText('Gemini work').first()).toBeVisible();
  await expect(page.getByText('Automatic reading')).toBeVisible();

  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await page.getByLabel('5-hour window used (%)').fill('20');
  await page.getByLabel('Weekly allowance used (%)').fill('40');
  await page.getByRole('button', { name: 'Record', exact: true }).last().click();
  await expect(page.getByText('Usage recorded')).toBeVisible();

  await reloadFromServer(page);
  await page.goto('/accounts');
  await expect(page.getByText('Google AI · Ultra 20x').first()).toBeVisible();

  await api.dispose();
});

test('a Google AI Plus plan, weekly only, is not asked for a 5-hour figure', async ({ page }) => {
  const { user, api } = await provisionedUser('geminiplus');
  const created = await api.post(`${API_URL}/api/v1/accounts`, {
    data: { provider: 'gemini', label: 'Gemini plus', planId: 'gemini-plus' },
  });
  expect(created.ok()).toBe(true);
  await signInAs(page, user);

  await page.goto('/accounts/gemini');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(page.getByLabel('Weekly allowance used (%)')).toBeVisible();
  await expect(page.getByLabel('5-hour window used (%)')).toHaveCount(0);
  await page.getByLabel('Weekly allowance used (%)').fill('30');
  await page.getByRole('button', { name: 'Record', exact: true }).last().click();
  await expect(page.getByText('Usage recorded')).toBeVisible();

  await api.dispose();
});

test('a GLM plan read from its unofficial endpoint says so, and the reader is the desktop app’s', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('glmreader');
  const created = await api.post(`${API_URL}/api/v1/accounts`, {
    data: {
      provider: 'bigmodel',
      label: 'CN plan',
      planId: 'bigmodel-pro',
      monthlyPriceCents: 2000,
    },
  });
  const account = await created.json();
  // What the desktop app sends after reading BigModel with the person's key.
  await api.post(`${API_URL}/api/v1/accounts/${account.id}/readings`, {
    data: {
      reportedPlan: 'pro',
      snapshot: {
        capturedAt: new Date().toISOString(),
        source: 'unofficial',
        status: 'ok',
        message: null,
        windows: [
          {
            key: 'weekly',
            kind: 'weekly',
            label: 'Weekly',
            utilization: 30,
            resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
            windowMinutes: 10080,
          },
        ],
        extraUsage: null,
      },
    },
  });
  await signInAs(page, user);

  await page.goto('/accounts/bigmodel');
  await expect(page.getByText('CN plan').first()).toBeVisible();
  await expect(page.getByText('Read from BigModel’s unofficial usage endpoint')).toBeVisible();

  // In a browser there is no key store and no reader: the dialog says where it runs.
  await page.getByRole('button', { name: 'Turn on', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Unofficial endpoint')).toBeVisible();
  await expect(dialog.getByText('runs in the ResetOwl desktop app')).toBeVisible();
  await expect(dialog.getByLabel(/API key/)).toHaveCount(0);

  await api.dispose();
});

test('a Google AI plan read through Antigravity CLI says so, and needs no key', async ({
  page,
}) => {
  const { user, api } = await provisionedUser('geminicli');
  const created = await api.post(`${API_URL}/api/v1/accounts`, {
    data: { provider: 'gemini', label: 'Gemini home', planId: 'gemini-pro' },
  });
  const account = await created.json();
  // What the desktop app sends after running `agy usage --json`.
  const reading = await api.post(`${API_URL}/api/v1/accounts/${account.id}/readings`, {
    data: {
      reportedPlan: null,
      snapshot: {
        capturedAt: new Date().toISOString(),
        source: 'cli',
        status: 'ok',
        message: null,
        windows: [
          {
            key: 'gemini-weekly',
            kind: 'weekly',
            label: 'Gemini Models · weekly',
            utilization: 42,
            resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
            windowMinutes: 10080,
          },
        ],
        extraUsage: null,
      },
    },
  });
  expect(reading.ok()).toBe(true);
  await signInAs(page, user);

  await page.goto('/accounts/gemini');
  await expect(page.getByText('Gemini home').first()).toBeVisible();
  await expect(page.getByText('Read from Antigravity CLI on this computer')).toBeVisible();

  // In a browser there is no CLI to run: the reader is off and the dialog says where it runs.
  await page.getByRole('button', { name: 'Turn on', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Off', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Open the ResetOwl desktop app')).toBeVisible();
  await expect(dialog.getByLabel(/API key/)).toHaveCount(0);

  await api.dispose();
});
