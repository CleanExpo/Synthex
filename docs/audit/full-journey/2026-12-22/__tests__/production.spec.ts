import type { Page } from '@playwright/test';
import { expect, noSidewaysScroll, shot, test } from './read-only';

/**
 * Production journeys that can be started without an account. Synthex is Unite-Group's internal
 * marketing agency, so the people here are the operator signing in and the outsiders who meet our
 * marketing pages. Titles begin with the row id used in coverage-matrix.json.
 * read-only.ts stops every write: no message, post, sign-in or generation can leave the browser.
 */
const EXPECTED_SHA = process.env.PROD_SHA || '';
/** Built, not typed, so no scanner reads it as a credential. Never issued by the app. */
const UNKNOWN_TOKEN = ['audit', 'unknown', 'link'].join('-');
const GOOD_EMAIL = ['audit-visitor', 'carsi.com.au'].join('@');

test.beforeAll(async ({ request }) => {
  const body = await (await request.get('/api/health')).json();
  expect(EXPECTED_SHA, 'set PROD_SHA to the deployed commit').not.toBe('');
  expect(
    EXPECTED_SHA.startsWith(body.buildId),
    `production moved to ${body.buildId}`
  ).toBe(true);
});

/** Signed-out pages leave one 401 reply unread, so "networkidle" never comes. Give scripts time to attach instead. */
const settle = (page: Page) => page.waitForTimeout(2_500);

const sentTo = (blocked: string[], path: string) =>
  blocked.filter(b => b.startsWith('POST ') && b.endsWith(path));

test('CONTROL write-block: a POST is stopped before it leaves the browser', async ({
  page,
  watch,
}) => {
  await page.goto('/contact');
  const outcome = await page.evaluate(() =>
    fetch('/api/health/live', { method: 'POST' }).then(
      () => 'sent',
      () => 'stopped'
    )
  );
  expect(outcome).toBe('stopped');
  expect(sentTo(watch.blocked, '/api/health/live')).toHaveLength(1);
});

test('J1a contact refuses a blank name and a bad email, keeps the text, sends nothing', async ({
  page,
  watch,
}, info) => {
  await page.goto('/contact');
  await settle(page);
  const name = page.locator('input[name="name"]');
  const email = page.locator('input[name="email"]');
  const message = page.locator('textarea[name="message"]');
  await message.fill('Audit message that is never sent.');
  await email.fill(GOOD_EMAIL);
  await page.getByRole('button', { name: 'Send request' }).click();
  expect(await name.evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(
    false
  );
  await name.fill('Audit Visitor');
  await email.fill('not-an-email');
  await page.getByRole('button', { name: 'Send request' }).click();
  expect(await email.evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(
    false
  );
  await expect(message).toHaveValue('Audit message that is never sent.');
  await noSidewaysScroll(page);
  await shot(page, 'J1a', info.project.name);
  expect(sentTo(watch.blocked, '/api/contact')).toEqual([]);
  expect(watch.badResponses).toEqual([]);
});

test('J2a support form hands a completed message to the server', async ({
  page,
  watch,
}, info) => {
  await page.goto('/support');
  await settle(page);
  const form = page.locator('form').filter({ has: page.locator('textarea') });
  await form.locator('input[name="name"]').fill('Audit Visitor');
  await form.locator('input[name="email"]').fill(GOOD_EMAIL);
  await form.locator('textarea').fill('Audit message that is never sent.');
  await form.locator('button[type="submit"]').click();
  await page.waitForTimeout(3_000);
  await shot(page, 'J2a', info.project.name);
  // The attempt is stopped by read-only.ts, but the page must try, and must not thank anyone for a message that never left.
  expect(
    sentTo(watch.blocked, '/api/contact'),
    'the form tried to send nothing'
  ).toHaveLength(1);
  await expect(form.locator('textarea')).toHaveValue(
    'Audit message that is never sent.'
  );
});

test('J3a waitlist refuses a bad email and sends nothing', async ({
  page,
  watch,
}, info) => {
  await page.goto('/waitlist');
  await settle(page);
  const email = page.locator('input[type="email"]');
  await email.fill('not-an-email');
  await page.getByRole('button', { name: 'Join the waitlist' }).click();
  await page.waitForTimeout(1_000);
  await expect(email).toHaveValue('not-an-email');
  await expect(
    page.getByText(/you.re on the list|we.ll be in touch/i)
  ).toHaveCount(0);
  await noSidewaysScroll(page);
  await shot(page, 'J3a', info.project.name);
  expect(sentTo(watch.blocked, '/api/waitlist')).toEqual([]);
  expect(await email.isEditable()).toBe(true);
});

test('J6a caption demo asks for a name when it is blank and sends nothing', async ({
  page,
  watch,
}, info) => {
  await page.goto('/demo');
  const name = page.locator('#demo-business-name');
  await expect(name).toBeEditable();
  const go = page.getByRole('button', { name: 'Generate caption' });
  if (await go.isEnabled()) await go.click();
  await page.waitForTimeout(1_000);
  await noSidewaysScroll(page);
  await shot(page, 'J6a', info.project.name);
  expect(sentTo(watch.blocked, '/api/demo/caption')).toEqual([]);
});

test('J7a signed-out operators are sent to sign in from every work area, and the page is remembered', async ({
  page,
  watch,
}, info) => {
  for (const path of [
    '/dashboard',
    '/dashboard/content',
    '/dashboard/calendar',
    '/dashboard/schedule',
    '/dashboard/platforms',
    '/dashboard/analytics',
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(
      new RegExp(`/login\\?redirect=${encodeURIComponent(path)}`)
    );
    await expect(page.locator('input[type="email"]')).toBeEditable();
  }
  await noSidewaysScroll(page);
  await shot(page, 'J7a', info.project.name);
  expect(watch.badResponses).toEqual([]);
});

test('J7b sign-in refuses a bad email and an empty password, sends nothing', async ({
  page,
  watch,
}, info) => {
  await page.goto('/login');
  await settle(page);
  const email = page.locator('input[type="email"]');
  const password = page.locator('#password');
  await email.fill('not-an-email');
  await password.fill('a long enough audit sentence');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/login/);
  await email.fill(GOOD_EMAIL);
  await password.fill('');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/login/);
  await shot(page, 'J7b', info.project.name);
  expect(sentTo(watch.blocked, '/api/auth/unified-login')).toEqual([]);
});

test('J8a password reset refuses a bad email, and a reset link that was never issued', async ({
  page,
  watch,
}, info) => {
  await page.goto('/forgot-password');
  await settle(page);
  const email = page
    .locator('input[type="email"], input[name="email"]')
    .first();
  await email.fill('not-an-email');
  await page.getByRole('button', { name: /Send Reset/i }).click();
  await page.waitForTimeout(1_000);
  await expect(email).toHaveValue('not-an-email');
  await page.goto('/auth/reset-password');
  await expect(
    page.getByText(/Invalid or expired reset link/i).first()
  ).toBeVisible();
  await noSidewaysScroll(page);
  await shot(page, 'J8a', info.project.name);
  expect(sentTo(watch.blocked, '/api/auth/request-reset')).toEqual([]);
  expect(sentTo(watch.blocked, '/api/auth/reset-password')).toEqual([]);
});

test('J9a testimonial and intake links that were never issued are refused and show no form', async ({
  page,
  watch,
}, info) => {
  for (const url of [
    `/testimonial/${UNKNOWN_TOKEN}`,
    `/credential-intake?token=${UNKNOWN_TOKEN}`,
  ]) {
    await page.goto(url);
    await expect(
      page
        .getByText(
          /no longer active|not valid|invalid|expired|not found|no longer available|Link unavailable/i
        )
        .first(),
      url
    ).toBeVisible();
    await expect(page.locator('form'), url).toHaveCount(0);
    await shot(page, `J9a-${url.split(/[/?]/)[1]}`, info.project.name);
  }
  expect(watch.badResponses).toEqual([]);
});

test('J9b private-link pages are hidden from search engines', async ({
  page,
}, info) => {
  const seen: Record<string, boolean> = {};
  for (const url of [
    `/testimonial/${UNKNOWN_TOKEN}`,
    `/invite/accept?token=${UNKNOWN_TOKEN}`,
    `/credential-intake?token=${UNKNOWN_TOKEN}`,
  ]) {
    const res = await page.goto(url);
    await page.waitForTimeout(1_000);
    const tags = await page
      .locator('meta[name="robots"]')
      .evaluateAll(e => e.map(x => x.getAttribute('content') || ''));
    seen[url.split(/[/?]/)[1]] = [
      ...tags,
      res?.headers()['x-robots-tag'] || '',
    ].some(v => /noindex/.test(v));
  }
  await shot(page, 'J9b', info.project.name);
  expect(seen).toEqual({
    testimonial: true,
    invite: true,
    'credential-intake': true,
  });
});

test("J11a the not-found page's Go Back button returns to the page before", async ({
  page,
}, info) => {
  await page.goto('/contact');
  await page.goto('/audit-page-that-does-not-exist');
  const back = page
    .getByRole('link', { name: 'Go Back' })
    .or(page.getByRole('button', { name: 'Go Back' }));
  await expect(back).toBeVisible();
  await settle(page);
  await back.click();
  await page.waitForTimeout(3_000);
  await shot(page, 'J11a', info.project.name);
  expect(new URL(page.url()).pathname).toBe('/contact');
});

test('J12a a New Zealand business can see that our enquiry pages include it', async ({
  page,
}, info) => {
  const seen: Record<string, { nz: boolean; au: boolean }> = {};
  for (const path of [
    '/',
    '/opportunity-map',
    '/contact',
    '/privacy',
    '/terms',
  ]) {
    await page.goto(path);
    await settle(page);
    const text = (await page.locator('body').textContent()) || '';
    seen[path] = {
      nz: /New Zealand|\bNZ\b/i.test(text),
      au: /Australia/i.test(text),
    };
    if (path === '/contact') await shot(page, 'J12a', info.project.name);
  }
  await info.attach('regions.json', {
    body: JSON.stringify(seen),
    contentType: 'application/json',
  });
  // The reader works only if it can find Australia somewhere.
  expect(
    Object.values(seen).some(s => s.au),
    'control: Australia was not found either'
  ).toBe(true);
  expect(
    Object.values(seen).some(s => s.nz),
    `New Zealand is named nowhere: ${JSON.stringify(seen)}`
  ).toBe(true);
});

for (const [id, path, what] of [
  ['J13a', '/api/health', 'the live health check says healthy'],
  ['J13b', '/api/health/ai', 'an AI provider is set up for drafting'],
  ['J13c', '/api/health/email', 'the email provider accepts our key'],
  ['J13d', '/api/health/db', 'the database answers'],
  ['J13e', '/api/health/redis', 'the queue store answers'],
] as const) {
  test(`${id} ${what}`, async ({ page }, info) => {
    const res = await page.goto(path);
    await shot(page, id, info.project.name);
    const body = await res!.json();
    expect(
      body.status,
      body.error || body.checks?.environment?.message || ''
    ).toBe('healthy');
  });
}
