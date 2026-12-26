import { existsSync } from 'node:fs';
import path from 'node:path';

/** What Node and npm need to start. Everything else on this machine is blanked. */
const KEEP = ['PATH', 'HOME', 'TMPDIR', 'SHELL', 'USER', 'LANG'];

/**
 * The environment for the server under test. Playwright adds the host environment to whatever it is given, so each
 * other host value is blanked, not left out. Allow-list: a new mail, AI or social key on this machine can never
 * reach a test that sends a real form.
 */
export function isolatedEnv(
  host: Record<string, string | undefined>,
  values: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(host)) {
    env[name] = KEEP.includes(name) ? (value ?? '') : '';
  }
  return { ...env, ...values };
}

/** Next.js also reads these files, and they can hold real keys. */
export function refuseEnvFiles(appDir: string) {
  const found = [
    '.env',
    '.env.local',
    '.env.production',
    '.env.production.local',
  ].filter(f => existsSync(path.join(appDir, f)));
  if (found.length > 0) {
    throw new Error(
      `The journey tests send real forms, so they do not run beside ${found.join(', ')}. Use a clean worktree.`
    );
  }
}
