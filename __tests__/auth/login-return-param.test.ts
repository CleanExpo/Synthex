/**
 * SYN-1215: /login reads its return path from ?redirect= only. A page that
 * sends a signed-out visitor to /login with any other parameter (for example
 * ?next=) loses the return path after sign-in (Codex discovery, d314860da:
 * app/unite-group/page.tsx used ?next=). Build the link with withReturnPath.
 */
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const ROOTS = ['app', 'lib', 'components', 'proxy.ts'];
const SOURCE = /\.(ts|tsx)$/;
// Return-path parameter names other than redirect. ?error= (a sign-in message)
// and ?ref= (a referral code) are not return paths and stay allowed.
const WRONG_PARAM =
  /\/(login|signup)\?(?:[^\s'"`]*&)?(next|return\w*|callback\w*|from|continue|dest\w*|goto|target)=/i;

function files(path: string): string[] {
  const st = statSync(path);
  if (st.isFile()) return SOURCE.test(path) ? [path] : [];
  return readdirSync(path)
    .filter(n => n !== 'node_modules' && !n.startsWith('.'))
    .flatMap(n => files(join(path, n)));
}

describe('links to /login and /signup carry the return path as ?redirect=', () => {
  const all = ROOTS.flatMap(r => files(r));

  it('reads real source files (positive control)', () => {
    expect(all.length).toBeGreaterThan(100);
    const seen = all.some(f =>
      readFileSync(f, 'utf8').includes('/login?redirect=')
    );
    expect(seen).toBe(true);
  });

  it('finds no other return parameter on a /login or /signup link', () => {
    const bad = all.flatMap(f =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ f, n: i + 1, line }))
        .filter(({ line }) => WRONG_PARAM.test(line))
        .map(({ f, n, line }) => `${f}:${n}: ${line.trim()}`)
    );
    expect(bad).toEqual([]);
  });

  it('the pattern catches the defect it guards (control)', () => {
    expect(WRONG_PARAM.test("redirect('/login?next=/unite-group');")).toBe(
      true
    );
    expect(WRONG_PARAM.test('`/login?redirect=${x}`')).toBe(false);
    expect(WRONG_PARAM.test('`/login?error=${encodeURIComponent(e)}`')).toBe(
      false
    );
    expect(WRONG_PARAM.test('`${base}/signup?ref=${code}`')).toBe(false);
    expect(WRONG_PARAM.test("'/login?error=x&returnTo=/a'")).toBe(true);
  });
});
