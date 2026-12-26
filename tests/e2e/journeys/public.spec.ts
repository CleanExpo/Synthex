// The journeys a person starts from a public page, without an account (UNI-4148). See audit/2026-12-21/JOURNEYS.md.
import type { Locator, Page } from '@playwright/test';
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

const isInvalid = (field: Locator) =>
  field.evaluate((e: HTMLInputElement) => !e.checkValidity());

// J1 and J2 are the same promise on two pages: a person writes to the team, and the team gets it.
const MESSAGE_PAGES = [
  { id: 'J1', path: '/contact', name: 'contact' },
  { id: 'J2', path: '/support', name: 'support' },
];

for (const { id, path, name } of MESSAGE_PAGES) {
  const form = (page: Page) =>
    page.locator('form').filter({ has: page.locator('textarea') });
  const fill = async (page: Page, unique: string) => {
    const f = form(page);
    await ready(f.locator('textarea'));
    await f.getByLabel('Name').fill("Sam O'Brien");
    await f.getByLabel('Email').fill(`sam-${unique}@example.test`);
    await f
      .getByLabel('Message')
      .fill(`Please help with our calendar.\nRef ${unique}`);
  };
  const send = (page: Page) =>
    form(page).getByRole('button', { name: /send/i });

  test(`${id} visitor happy: a ${name} message reaches the team once and is confirmed`, async ({
    page,
    mail,
    unique,
  }, info) => {
    await page.goto(path);
    const posts = countPosts(page, '/api/contact');
    await fill(page, unique);
    await noSidewaysScroll(page);
    // The form sits inside its column: a card that is too narrow lets it poke out.
    expect(
      await form(page).evaluate(
        f =>
          f.getBoundingClientRect().right -
          f.parentElement!.parentElement!.getBoundingClientRect().right
      )
    ).toBeLessThanOrEqual(1);
    await send(page).dblclick();
    const thanks = form(page)
      .getByRole('status')
      .filter({ hasText: /received/i });
    await readable(thanks);
    await evidence(page, `${id}-visitor-${info.project.name}-happy`);
    expect(posts()).toBe(1);
    const mails = await mail.containing(unique);
    expect(mails).toHaveLength(1);
    expect(mails[0].html).toContain('Sam O&#39;Brien');
    expect(mails[0].html).toContain(`Ref ${unique}`);
    expect(mails[0].reply_to).toEqual(`sam-${unique}@example.test`);
    // The confirmation is the person's only receipt, so it must not disappear by itself.
    await page.waitForTimeout(6_000);
    await expect(thanks).toBeVisible();
  });

  test(`${id} visitor invalid: a ${name} message with gaps is refused and nothing is sent`, async ({
    page,
    mail,
    unique,
  }, info) => {
    await page.goto(path);
    const posts = countPosts(page, '/api/contact');
    await ready(form(page).locator('textarea'));
    await send(page).click();
    expect(await isInvalid(form(page).getByLabel('Name'))).toBe(true);
    await fill(page, unique);
    await form(page).getByLabel('Email').fill(`not-an-email-${unique}`);
    await send(page).click();
    expect(await isInvalid(form(page).getByLabel('Email'))).toBe(true);
    // The server takes 100 characters of name, so the box must not accept more and then fail.
    await form(page).getByLabel('Name').fill('');
    await form(page).getByLabel('Name').pressSequentially('N'.repeat(105));
    expect((await form(page).getByLabel('Name').inputValue()).length).toBe(100);
    expect(posts()).toBe(0);
    // Spaces are not a name and not a message (found by the second auditor, UNI-4203).
    for (const box of ['Name', 'Message']) {
      await fill(page, unique);
      await form(page).getByLabel(box).fill('   ');
      const refused = replyFrom(page, '/api/contact');
      await send(page).click();
      expect((await refused).status()).toBe(400);
      await readable(form(page).getByRole('alert'));
    }
    await evidence(page, `${id}-visitor-${info.project.name}-invalid`);
    expect(await mail.containing(unique)).toHaveLength(0);
  });

  test(`${id} visitor unexpected: in a mail outage the ${name} page says so, keeps the message and works on retry`, async ({
    page,
    mail,
    unique,
  }, info) => {
    await page.goto(path);
    await fill(page, unique);
    await mail.fail(unique);
    const failed = replyFrom(page, '/api/contact');
    await send(page).click();
    expect((await failed).status()).toBeGreaterThanOrEqual(500);
    const alert = form(page).getByRole('alert');
    await readable(alert);
    await evidence(page, `${id}-visitor-${info.project.name}-unexpected`);
    await expect(form(page).getByLabel('Message')).toHaveValue(
      new RegExp(unique)
    );
    // Neither a page of HTML nor an empty success is a receipt.
    for (const reply of [
      { status: 200, contentType: 'text/html', body: '<h1>Hello</h1>' },
      { status: 201, body: '' },
    ]) {
      await page.route('**/api/contact', route => route.fulfill(reply), {
        times: 1,
      });
      await send(page).click();
      await readable(alert);
      await expect(form(page).getByLabel('Message')).toHaveValue(
        new RegExp(unique)
      );
    }
    await mail.heal(unique);
    await send(page).click();
    await readable(form(page).getByRole('status'));
    expect(await mail.containing(unique)).toHaveLength(1);
  });
}

test('J2 visitor: every help card on the support page leads somewhere', async ({
  page,
}) => {
  await page.goto('/support');
  const cards = page.getByRole('navigation', { name: 'Ways to get help' });
  const links = cards.getByRole('link');
  await expect(links).toHaveCount(3);
  for (const link of await links.all()) {
    const to = (await link.getAttribute('href')) ?? '';
    if (to.startsWith('#')) await expect(page.locator(to)).toHaveCount(1);
    else expect(to).toBe('mailto:support@synthex.social');
  }
  // Nothing else on the page may look like a button and do nothing.
  const dead = await page
    .locator('main .cursor-pointer, .cursor-pointer')
    .evaluateAll(
      all =>
        all.filter(e => !e.closest('a, button, label, summary, select')).length
    );
  expect(dead).toBe(0);
});

test('J3 visitor invalid: the waitlist refuses a wrong address and sends nothing', async ({
  page,
  unique,
}, info) => {
  await page.goto('/waitlist');
  const posts = countPosts(page, '/api/waitlist');
  const email = page.getByLabel('Email address');
  await ready(email);
  await email.fill(`not-an-email-${unique}`);
  await page.getByRole('button', { name: 'Join the waitlist' }).click();
  expect(await isInvalid(email)).toBe(true);
  await noSidewaysScroll(page);
  await evidence(page, `J3-visitor-${info.project.name}-invalid`);
  expect(posts()).toBe(0);
});

test('J3 visitor unexpected: in an outage the waitlist does not promise a place', async ({
  page,
  unique,
}, info) => {
  await page.goto('/waitlist');
  const email = page.getByLabel('Email address');
  await ready(email);
  await email.fill(`sam-${unique}@example.test`);
  const join = page.getByRole('button', { name: 'Join the waitlist' });
  const failed = replyFrom(page, '/api/waitlist');
  await join.click();
  expect((await failed).status()).toBeGreaterThanOrEqual(500);
  const alert = page.locator('form').getByRole('alert');
  await readable(alert);
  // The person's own connection is fine; the fault is ours.
  await expect(alert).not.toContainText(/your connection/i);
  await evidence(page, `J3-visitor-${info.project.name}-unexpected`);
  await expect(email).toHaveValue(`sam-${unique}@example.test`);
  for (const reply of [
    { status: 200, contentType: 'text/html', body: '<h1>Hello</h1>' },
    { status: 201, body: '{}', contentType: 'application/json' },
  ]) {
    await page.route('**/api/waitlist', route => route.fulfill(reply), {
      times: 1,
    });
    await join.click();
    await readable(alert);
  }
  await expect(page.getByText("You're on the list!")).toHaveCount(0);
});

test('J4 visitor invalid: the opportunity map asks for a website and keeps the text', async ({
  page,
  unique,
}, info) => {
  await page.goto('/opportunity-map');
  const box = page.getByLabel(/Website, social links/);
  await ready(box);
  const text = `No website here, only a note ${unique}`;
  await box.fill(text);
  const reply = replyFrom(page, '/api/opportunity-map');
  await page.getByRole('button', { name: /Build my free map/ }).click();
  expect((await reply).status()).toBe(400);
  const alert = page.locator('#map-intake-error');
  await readable(alert);
  await noSidewaysScroll(page);
  await evidence(page, `J4-visitor-${info.project.name}-invalid`);
  await expect(box).toHaveValue(text);
});

test('J5 visitor invalid: the idea explorer refuses a fragment in plain words', async ({
  page,
}, info) => {
  await page.goto('/intentscape');
  const box = page.getByPlaceholder(/better product images/);
  await ready(box);
  await box.pressSequentially('too short');
  const posts = countPosts(page, '/api/intentscape/public/expand');
  await page
    .locator('form', { has: box })
    .locator('button[type=submit]')
    .click();
  // The browser itself refuses it and says how many characters are needed.
  expect(await isInvalid(box)).toBe(true);
  await expect(box).toHaveValue('too short');
  // Twelve spaces satisfy the browser's length check, but they are not an idea (UNI-4203).
  await box.fill(' '.repeat(12));
  await page
    .locator('form', { has: box })
    .locator('button[type=submit]')
    .click();
  await readable(page.locator('form', { has: box }).getByRole('alert'));
  await noSidewaysScroll(page);
  await evidence(page, `J5-visitor-${info.project.name}-invalid`);
  expect(posts()).toBe(0);
});

test('J5 visitor unexpected: in an outage the idea explorer says so and keeps the idea', async ({
  page,
  unique,
}, info) => {
  await page.goto('/intentscape');
  const box = page.getByPlaceholder(/better product images/);
  await ready(box);
  const idea = `We want more weekday bookings but are not sure why they fell. ${unique}`;
  await box.fill(idea);
  const form = page.locator('form', { has: box });
  const failed = replyFrom(page, '/api/intentscape/public/expand');
  await form.locator('button[type=submit]').click();
  expect((await failed).status()).toBeGreaterThanOrEqual(500);
  await readable(form.getByRole('alert'));
  await evidence(page, `J5-visitor-${info.project.name}-unexpected`);
  await expect(box).toHaveValue(idea);
});

test('J6 visitor happy: the caption demo labels a sample as a sample', async ({
  page,
}, info) => {
  await page.goto('/demo');
  const box = page.getByLabel('Business name');
  await ready(box);
  await box.fill("O'Brien & Sons Café");
  await page.getByRole('button', { name: 'Generate caption' }).click();
  // No AI key is present here, so the only honest answer is the labelled sample.
  // The page itself must bring the label and the whole caption on screen: the test never scrolls.
  await expect(page.getByText(/Sample caption/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/^O'Brien & Sons Café/)).toBeInViewport({
    ratio: 1,
  });
  await noSidewaysScroll(page);
  await evidence(page, `J6-visitor-${info.project.name}-happy`);
});

test('J6 visitor invalid: the caption demo needs a name and limits its length', async ({
  page,
}, info) => {
  await page.goto('/demo');
  const box = page.getByLabel('Business name');
  await ready(box);
  const posts = countPosts(page, '/api/demo/caption');
  await page.getByRole('button', { name: 'Generate caption' }).click();
  expect(await isInvalid(box)).toBe(true);
  await box.pressSequentially('N'.repeat(85));
  expect((await box.inputValue()).length).toBe(80);
  await box.fill('   ');
  await page.getByRole('button', { name: 'Generate caption' }).click();
  await readable(page.getByText('Please type your business name.'));
  await evidence(page, `J6-visitor-${info.project.name}-invalid`);
  expect(posts()).toBe(0);
});

test('J6 visitor unexpected: a broken reply is an error, never a caption', async ({
  page,
}, info) => {
  await page.goto('/demo');
  const box = page.getByLabel('Business name');
  await ready(box);
  await box.fill('Corner Bakery');
  await page.route('**/api/demo/caption', route =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>x</h1>' })
  );
  await page.getByRole('button', { name: 'Generate caption' }).click();
  await readable(page.getByText('We could not generate a caption just now.'));
  await evidence(page, `J6-visitor-${info.project.name}-unexpected`);
  await expect(box).toHaveValue('Corner Bakery');
});

test('J9 reviewer unexpected: in an outage a testimonial link is not called expired', async ({
  page,
  unique,
}, info) => {
  const failed = replyFrom(page, '/api/public/testimonials/', 'GET');
  await page.goto(`/testimonial/audit-${unique}`);
  expect((await failed).status()).toBeGreaterThanOrEqual(500);
  const main = page.locator('body');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await evidence(page, `J9-reviewer-${info.project.name}-unexpected`);
  await expect(main).not.toContainText(/expired|removed|unexpected end/i);
  await expect(page.getByRole('button', { name: /try again/i })).toBeVisible();
});
