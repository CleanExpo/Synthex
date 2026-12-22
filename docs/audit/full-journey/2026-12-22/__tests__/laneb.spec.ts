import { test, expect, shot, type Watch } from './read-only';
import type { Page } from '@playwright/test';

const MADE_UP = 'made-up-never-issued-laneb';
const BAD_EMAIL = 'not-an-email';
const FAKE_EMAIL = 'lane-b-qa@carsi.com.au';
const KEPT_MESSAGE = 'Lane B typed message that must be kept';

function deviceName(project: string) {
  return project;
}

async function pause(page: Page, ms = 2500) {
  await page.waitForTimeout(ms);
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await pause(page);
  const noThanks = page.getByRole('button', { name: 'No thanks' });
  if (await noThanks.isVisible().catch(() => false)) {
    await noThanks.click();
    await page.waitForTimeout(300);
  }
}

function siteWrites(watch: Watch) {
  return watch.blocked.filter(entry => {
    const lower = entry.toLowerCase();
    if (lower.includes('/api/analytics/')) return false;
    if (lower.includes('googleapis.com')) return false;
    if (lower.includes('youtube.com')) return false;
    if (lower.includes('google-analytics.com')) return false;
    if (lower.includes('googletagmanager.com')) return false;
    if (lower.includes('doubleclick.net')) return false;
    return true;
  });
}

async function robotsContent(page: Page) {
  return page
    .locator('meta[name="robots"]')
    .evaluateAll(nodes =>
      nodes.map(n => (n.getAttribute('content') || '').toLowerCase())
    );
}

test('J1a contact refuses blank name then bad email and keeps the message', async ({
  page,
  watch,
}, info) => {
  await open(page, '/contact');
  await expect(page.locator('#name')).toBeVisible();
  await page.locator('#message').fill(KEPT_MESSAGE);
  await page.getByRole('button', { name: /send request/i }).click();
  await pause(page, 800);
  await expect(page.locator('#message')).toHaveValue(KEPT_MESSAGE);
  expect(
    siteWrites(watch),
    'blank name must not post the contact form'
  ).toEqual([]);

  await page.locator('#name').fill('Lane B');
  await page.locator('#email').fill(BAD_EMAIL);
  await page.locator('#message').fill(KEPT_MESSAGE);
  await page.getByRole('button', { name: /send request/i }).click();
  await pause(page, 800);
  await expect(page.locator('#message')).toHaveValue(KEPT_MESSAGE);
  await expect(page.locator('#email')).toHaveValue(BAD_EMAIL);
  expect(siteWrites(watch), 'bad email must not post the contact form').toEqual(
    []
  );

  await page.getByRole('button', { name: /send request/i }).dblclick();
  await pause(page, 500);
  expect(siteWrites(watch)).toEqual([]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await pause(page);
  await shot(page, 'J1a', deviceName(info.project.name));
});

test('J2a support complete form tries to send the message', async ({
  page,
  watch,
}, info) => {
  await open(page, '/support');
  await expect(page.locator('#name')).toBeVisible();
  await page.locator('#name').fill('Lane B Tester');
  await page.locator('#email').fill(FAKE_EMAIL);
  await page.locator('#subject').selectOption({ label: 'Support' });
  await page.locator('#message').fill('Lane B read-only support check');
  const send = page.locator('form button[type="submit"]');
  await expect(send).toBeVisible();
  await send.click();
  await pause(page, 1500);
  const writes = siteWrites(watch);
  expect(
    writes.some(w => w.includes('POST') && w.includes('/api/contact')),
    `expected a contact send attempt, blocked writes were: ${writes.join(' | ') || '(none)'}`
  ).toBeTruthy();
  await send.dblclick().catch(() => undefined);
  await pause(page, 500);
  await shot(page, 'J2a', deviceName(info.project.name));
});

test('J3a waitlist refuses a bad email and shows no confirmation', async ({
  page,
  watch,
}, info) => {
  await open(page, '/waitlist');
  await expect(page.locator('#email')).toBeVisible();
  await page.locator('#email').fill(BAD_EMAIL);
  const join = page.getByRole('button', { name: /join the waitlist/i });
  await join.click({ force: true });
  await pause(page, 1000);
  await join.dblclick({ force: true }).catch(() => undefined);
  await pause(page, 500);
  const body = (await page.locator('body').innerText()).toLowerCase();
  expect(body).not.toMatch(
    /you.?re on the (list|waitlist)|thanks for joining|check your (email|inbox)|confirmation/
  );
  expect(siteWrites(watch), 'bad waitlist email must not post').toEqual([]);
  await expect(page.locator('#email')).toHaveValue(BAD_EMAIL);
  await shot(page, 'J3a', deviceName(info.project.name));
});

test('J6a demo refuses a caption request with no business name', async ({
  page,
  watch,
}, info) => {
  await open(page, '/demo');
  await expect(page.locator('#demo-business-name')).toBeVisible();
  await page.locator('#demo-business-name').fill('');
  await page.getByRole('button', { name: /generate caption/i }).click();
  await pause(page, 1000);
  await page
    .getByRole('button', { name: /generate caption/i })
    .dblclick()
    .catch(() => undefined);
  await pause(page, 800);
  const body = await page.locator('body').innerText();
  expect(body.toLowerCase()).not.toMatch(
    /here.?s your caption|generated caption|your caption:/
  );
  const writes = siteWrites(watch);
  expect(
    writes,
    `demo must not generate, writes: ${writes.join(' | ')}`
  ).toEqual([]);
  await shot(page, 'J6a', deviceName(info.project.name));
});

test('J7a signed-out dashboard pages send the operator to sign in and remember the page', async ({
  page,
}, info) => {
  const paths = [
    '/dashboard',
    '/dashboard/content',
    '/dashboard/calendar',
    '/dashboard/schedule',
    '/dashboard/platforms',
    '/dashboard/analytics',
  ];
  for (const path of paths) {
    await open(page, path);
    const url = new URL(page.url());
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('redirect')).toBe(path);
    await expect(page.locator('#email')).toBeVisible();
  }
  await page.goBack();
  await pause(page);
  await shot(page, 'J7a', deviceName(info.project.name));
});

test('J7b login refuses a bad email then an empty password', async ({
  page,
  watch,
}, info) => {
  await open(page, '/login');
  await expect(page.locator('#email')).toBeVisible();
  await page.locator('#email').fill(BAD_EMAIL);
  await page.locator('#password').fill('not-a-real-password');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await pause(page, 800);
  expect(page.url()).toContain('/login');
  expect(siteWrites(watch), 'bad login email must not post').toEqual([]);

  await page.locator('#email').fill(FAKE_EMAIL);
  await page.locator('#password').fill('');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await pause(page, 800);
  await page
    .getByRole('button', { name: /^sign in$/i })
    .dblclick()
    .catch(() => undefined);
  await pause(page, 400);
  expect(page.url()).toContain('/login');
  expect(siteWrites(watch), 'empty password must not post').toEqual([]);
  await shot(page, 'J7b', deviceName(info.project.name));
});

test('J8a forgot-password refuses a bad email and reset page rejects a missing code', async ({
  page,
  watch,
}, info) => {
  await open(page, '/forgot-password');
  await expect(page.locator('#email')).toBeVisible();
  await page.locator('#email').fill(BAD_EMAIL);
  await page.getByRole('button', { name: /send reset instructions/i }).click();
  await pause(page, 800);
  expect(siteWrites(watch), 'bad reset email must not post').toEqual([]);
  const forgotText = (await page.locator('body').innerText()).toLowerCase();
  expect(forgotText).not.toMatch(
    /check your (email|inbox)|we.?ve sent|reset link sent/
  );

  await open(page, '/auth/reset-password');
  const resetText = await page.locator('body').innerText();
  expect(resetText.toLowerCase()).toMatch(/invalid|expired/);
  await shot(page, 'J8a', deviceName(info.project.name));
});

test('J9a never-issued testimonial and credential links say they do not work and show no form', async ({
  page,
}, info) => {
  await open(page, `/testimonial/${MADE_UP}`);
  const tText = (await page.locator('body').innerText()).toLowerCase();
  expect(tText).toMatch(
    /no longer active|does not work|invalid|expired|not found|unavailable/
  );
  await expect(page.locator('form')).toHaveCount(0);
  await expect(
    page.locator("textarea, input[type='text'], input[type='email']")
  ).toHaveCount(0);

  await open(page, `/credential-intake?token=${MADE_UP}`);
  const cText = (await page.locator('body').innerText()).toLowerCase();
  expect(cText).toMatch(/invalid|expired|unavailable|does not work|no longer/);
  await expect(page.locator('form')).toHaveCount(0);
  await expect(
    page.locator("textarea, input[type='password'], input[type='text']")
  ).toHaveCount(0);
  await shot(page, 'J9a', deviceName(info.project.name));
});

test('J9b never-issued invite links tell search engines not to list them', async ({
  page,
}, info) => {
  const paths = [
    `/testimonial/${MADE_UP}`,
    `/credential-intake?token=${MADE_UP}`,
    `/invite/accept?token=${MADE_UP}`,
  ];
  const failures: string[] = [];
  for (const path of paths) {
    await open(page, path);
    if (path.startsWith('/invite/')) await pause(page, 4000);
    const robots = await robotsContent(page);
    const header = '';
    const joined = robots.join(' | ');
    if (!robots.some(r => r.includes('noindex'))) {
      failures.push(`${path} robots=${joined || '(none)'} ${header}`);
    }
  }
  await shot(page, 'J9b', deviceName(info.project.name));
  expect(failures, failures.join('; ')).toEqual([]);
});

test('J11a contact then a missing page then Go Back returns to contact', async ({
  page,
}, info) => {
  await open(page, '/contact');
  await expect(page).toHaveURL(/\/contact/);
  await open(page, '/this-page-does-not-exist-laneb-404');
  await expect(page.getByText(/page not found/i)).toBeVisible();
  const goBack = page
    .getByRole('link', { name: /go back/i })
    .or(page.getByRole('button', { name: /go back/i }));
  await goBack.first().click();
  await pause(page);
  await shot(page, 'J11a', deviceName(info.project.name));
  await expect(page).toHaveURL(/\/contact\/?$/);
});

test('J12a public pages name New Zealand and the search also finds Australia', async ({
  page,
}, info) => {
  const paths = ['/', '/opportunity-map', '/contact', '/privacy', '/terms'];
  let foundNz = false;
  let foundAu = false;
  const seen: string[] = [];
  for (const path of paths) {
    await open(page, path);
    const text = await page.locator('body').innerText();
    const html = await page.content();
    const hay = `${text}\n${html}`;
    if (/new zealand/i.test(hay)) foundNz = true;
    if (/australia/i.test(hay)) foundAu = true;
    seen.push(
      `${path}: nz=${/new zealand/i.test(hay)} au=${/australia/i.test(hay)}`
    );
  }
  await shot(page, 'J12a', deviceName(info.project.name));
  expect(
    foundAu,
    `Australia search must work. ${seen.join('; ')}`
  ).toBeTruthy();
  expect(
    foundNz,
    `At least one page must name New Zealand. ${seen.join('; ')}`
  ).toBeTruthy();
});

async function healthStatus(page: Page, path: string) {
  const resp = await page.goto(path, { waitUntil: 'domcontentloaded' });
  await pause(page, 1500);
  const raw = await page.locator('body').innerText();
  let json: { status?: string; buildId?: string } = {};
  try {
    json = JSON.parse(raw);
  } catch {
    json = {};
  }
  return { http: resp?.status() ?? 0, json, raw };
}

test('J13a /api/health status is healthy', async ({ page }, info) => {
  const { json, raw } = await healthStatus(page, '/api/health');
  await shot(page, 'J13a', deviceName(info.project.name));
  expect(json.status, raw.slice(0, 400)).toBe('healthy');
});

test('J13b /api/health/ai status is healthy', async ({ page }, info) => {
  const { json, raw } = await healthStatus(page, '/api/health/ai');
  await shot(page, 'J13b', deviceName(info.project.name));
  expect(json.status, raw.slice(0, 400)).toBe('healthy');
});

test('J13c /api/health/email status is healthy', async ({ page }, info) => {
  const { json, raw } = await healthStatus(page, '/api/health/email');
  await shot(page, 'J13c', deviceName(info.project.name));
  expect(json.status, raw.slice(0, 400)).toBe('healthy');
});

test('J13d /api/health/db status is healthy', async ({ page }, info) => {
  const { json, raw } = await healthStatus(page, '/api/health/db');
  await shot(page, 'J13d', deviceName(info.project.name));
  expect(json.status, raw.slice(0, 400)).toBe('healthy');
});

test('J13e /api/health/redis status is healthy', async ({ page }, info) => {
  const { json, raw } = await healthStatus(page, '/api/health/redis');
  await shot(page, 'J13e', deviceName(info.project.name));
  expect(json.status, raw.slice(0, 400)).toBe('healthy');
});
