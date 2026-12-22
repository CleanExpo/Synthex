import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  expect,
  test as base,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { MAIL_PORT } from './playwright.config';

const MAIL = `http://127.0.0.1:${MAIL_PORT}`;

/** Words a person must never be shown: field names, codes, parser errors and log lines. */
export const SERVER_WORDS =
  /[a-z]_[a-z]|unexpected (token|end)|\bjson\b|internal server|undefined|\bnull\b|exception|prisma|zod|refused|\.internal|\b[45]\d\d\b/i;

type Mail = { subject: string; html: string; reply_to?: string | string[] };

/** A documentation-range address for each test, so the per-address limits never decide a result. */
const testAddress = () => {
  const n = () => (1 + Math.floor(Math.random() * 65534)).toString(16);
  return `2001:db8:${n()}:${n()}:${n()}::1`;
};

export const test = base.extend<{
  unique: string;
  mail: {
    containing: (marker: string) => Promise<Mail[]>;
    fail: (marker: string) => Promise<void>;
    heal: (marker: string) => Promise<void>;
  };
}>({
  unique: async ({}, use) => {
    await use(randomUUID().slice(0, 8));
  },
  mail: async ({ request }, use) => {
    const post = async (route: string, marker: string) => {
      const res = await request.post(`${MAIL}${route}`, { data: { marker } });
      expect(res.ok()).toBeTruthy();
    };
    await use({
      containing: async marker => {
        const all = (await (
          await request.get(`${MAIL}/__sent`)
        ).json()) as Mail[];
        return all.filter(m => JSON.stringify(m).includes(marker));
      },
      fail: marker => post('/__fail', marker),
      heal: marker => post('/__heal', marker),
    });
  },
  context: async ({ context }, use) => {
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': testAddress() });
    // The browser may reach this machine only: no analytics, video hosts or social networks.
    await context.route(/^https?:\/\/(?!localhost:|127\.0\.0\.1:)/, route =>
      route.abort()
    );
    await use(context);
  },
});
export { expect };

/** React has attached to this element; before that a click is a plain browser submit. */
export async function ready(field: Locator) {
  await expect
    .poll(() =>
      field.evaluate(el =>
        Object.keys(el).some(k => k.startsWith('__reactProps'))
      )
    )
    .toBe(true);
  await expect(field).toBeEnabled();
}

/** The API reply to the next request. */
export const replyFrom = (
  page: Page,
  api: string,
  method = 'POST'
): Promise<Response> =>
  page.waitForResponse(
    r =>
      new URL(r.url()).pathname.startsWith(api) &&
      r.request().method() === method
  );

/** Counts posts to an API, to prove a refused form sent nothing and a double click sent one. */
export function countPosts(page: Page, api: string): () => number {
  let n = 0;
  page.on('request', r => {
    if (new URL(r.url()).pathname === api && r.method() === 'POST') n += 1;
  });
  return () => n;
}

/** The person can read the whole answer without scrolling, and it carries no server wording. */
export async function readable(answer: Locator) {
  await expect(answer).toBeInViewport({ ratio: 1 });
  await expect(answer).not.toContainText(SERVER_WORDS);
}

export async function noSidewaysScroll(page: Page) {
  const extra = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(extra, 'page scrolls sideways').toBeLessThanOrEqual(0);
}

/** Saves the matrix cell's screenshot when AUDIT_EVIDENCE_DIR is set. */
export async function evidence(page: Page, cell: string) {
  const dir = process.env.AUDIT_EVIDENCE_DIR;
  if (dir) {
    await page.screenshot({
      path: path.join(dir, `${cell}.jpg`),
      type: 'jpeg',
      quality: 60,
    });
  }
}
