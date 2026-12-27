import path from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

/**
 * Production fixture. Every request that is not GET or HEAD is stopped in the browser and
 * recorded, so no step here can sign up, pay, send a message or write a row.
 * Page problems (console errors, 5xx answers) are recorded beside it.
 */
export type Watch = {
  blocked: string[];
  consoleErrors: string[];
  badResponses: string[];
};

/**
 * PLANT=return|field|write|intake breaks the page in the browser only, to prove that each
 * passing check goes red for its own reason.
 */
function plantFault(kind: string) {
  let sent = false;
  setInterval(() => {
    if (kind === 'field')
      document
        .querySelectorAll(
          'input[type="email"], input[name="email"], input[type="password"], #demo-business-name'
        )
        .forEach(e => e.setAttribute('readonly', ''));
    if (kind === 'write' && !sent && document.querySelector('form')) {
      sent = true;
      for (const u of [
        '/api/contact',
        '/api/waitlist',
        '/api/auth/unified-login',
        '/api/auth/request-reset',
        '/api/auth/reset-password',
        '/api/demo/caption',
        '/api/opportunity-map',
      ])
        fetch(u, { method: 'POST' }).catch(() => undefined);
    }
    if (kind === 'return' && location.pathname === '/login' && location.search)
      history.replaceState(null, '', '/login');
    if (kind === 'intake' && !document.querySelector('form') && document.body)
      document.body.appendChild(document.createElement('form'));
  }, 20);
}

export const test = base.extend<{ watch: Watch }>({
  watch: [
    async ({ context, page }, use, info) => {
      const watch: Watch = { blocked: [], consoleErrors: [], badResponses: [] };
      await context.route('**/*', route => {
        const r = route.request();
        if (r.method() === 'GET' || r.method() === 'HEAD')
          return route.continue();
        const u = new URL(r.url());
        watch.blocked.push(`${r.method()} ${u.origin}${u.pathname}`);
        return route.abort('blockedbyclient');
      });
      if (process.env.PLANT)
        await context.addInitScript(plantFault, process.env.PLANT);
      page.on('console', m => {
        // A stopped write logs its own error; that is this fixture, not the site.
        if (m.type() === 'error' && !m.text().includes('ERR_BLOCKED_BY_CLIENT'))
          watch.consoleErrors.push(m.text().slice(0, 300));
      });
      page.on('pageerror', e =>
        watch.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`)
      );
      page.on('response', r => {
        if (r.status() >= 500)
          watch.badResponses.push(`${r.status()} ${new URL(r.url()).pathname}`);
      });
      await use(watch);
      await info.attach('watch.json', {
        body: JSON.stringify(watch),
        contentType: 'application/json',
      });
    },
    { auto: true },
  ],
});

export async function shot(page: Page, id: string, device: string) {
  const lane = process.env.LANE || 'lane-a';
  await page.screenshot({
    path: path.join(__dirname, '..', 'evidence', lane, `${id}-${device}.jpg`),
    type: 'jpeg',
    quality: 55,
  });
}

export async function noSidewaysScroll(page: Page) {
  const extra = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(extra, 'page scrolls sideways').toBeLessThanOrEqual(1);
}

export { expect };
