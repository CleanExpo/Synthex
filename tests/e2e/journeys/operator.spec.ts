// The operator's way in, as far as it can be walked without a database (UNI-4148).
import {
  countPosts,
  evidence,
  expect,
  noSidewaysScroll,
  readable,
  ready,
  replyFrom,
  test,
} from './helpers';

test('J7 operator invalid: signed out, the dashboard asks for sign-in and gaps are refused', async ({
  page,
}, info) => {
  await page.goto('/dashboard/content?tab=drafts');
  await expect(page).toHaveURL(
    /\/login\?redirect=%2Fdashboard%2Fcontent%3Ftab%3Ddrafts/
  );
  const email = page.locator('#email');
  await ready(email);
  const posts = countPosts(page, '/api/auth/unified-login');
  await email.fill('not-an-email');
  await page.locator('#password').fill('made-up-words');
  await page.locator('form button[type=submit]').click();
  expect(await email.evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(
    false
  );
  await noSidewaysScroll(page);
  await evidence(page, `J7-operator-${info.project.name}-invalid`);
  expect(posts()).toBe(0);
});

test('J8 operator invalid: a password reset needs a real address', async ({
  page,
}, info) => {
  await page.goto('/forgot-password');
  const email = page.locator('#email');
  await ready(email);
  const posts = countPosts(page, '/api/auth/request-reset');
  await email.fill('not-an-email');
  await page.getByRole('button', { name: 'Send Reset Instructions' }).click();
  expect(await email.evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(
    false
  );
  await noSidewaysScroll(page);
  await evidence(page, `J8-operator-${info.project.name}-invalid`);
  expect(posts()).toBe(0);
});

test('J8 operator unexpected: in an outage no reset email is promised', async ({
  page,
  unique,
}, info) => {
  await page.goto('/forgot-password');
  const email = page.locator('#email');
  await ready(email);
  await email.fill(`audit-${unique}@example.test`);
  const failed = replyFrom(page, '/api/auth/request-reset');
  await page.getByRole('button', { name: 'Send Reset Instructions' }).click();
  expect((await failed).status()).toBeGreaterThanOrEqual(500);
  await readable(page.locator('form').getByRole('alert'));
  await evidence(page, `J8-operator-${info.project.name}-unexpected`);
  await expect(email).toHaveValue(`audit-${unique}@example.test`);
  await expect(page.getByText(/check your email/i)).toHaveCount(0);
});
