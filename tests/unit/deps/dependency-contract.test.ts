/**
 * @jest-environment node
 *
 * Holds three dependency facts that a grouped bump can change without any
 * other check going red (found on PR #1166).
 */
import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { z } from 'zod';

const ROOT = path.join(__dirname, '../../..');
const readJson = (file: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

const rootPkg = readJson('package.json');
const lockPackages = readJson('package-lock.json').packages;

describe('zod date-time inputs', () => {
  // Since zod 4.6 a time with Z or an offset must carry seconds, as RFC 3339
  // requires. The API keeps that rule: callers send seconds.
  it.each([
    ['2026-12-22T10:30:00Z', true],
    ['2026-12-22T10:30:00.000Z', true],
    ['2026-12-22T10:30Z', false],
    ['2026-12-22T10:30', false],
  ])('datetime() on %s is %s', (value, accepted) => {
    expect(z.string().datetime().safeParse(value).success).toBe(accepted);
  });

  it.each([
    ['2026-12-22T10:30:00+10:00', true],
    ['2026-12-22T10:30+10:00', false],
  ])('datetime({ offset: true }) on %s is %s', (value, accepted) => {
    expect(z.string().datetime({ offset: true }).safeParse(value).success).toBe(
      accepted
    );
  });
});

describe('agent SDK peer dependencies', () => {
  // .npmrc sets legacy-peer-deps=true, so npm never reports an unmet peer.
  const peers = Object.entries<string>(
    lockPackages['node_modules/@anthropic-ai/claude-agent-sdk'].peerDependencies
  );

  it('lists peers to check', () => {
    expect(peers.length).toBeGreaterThan(0);
  });

  it.each(peers)('%s %s is declared and locked', (name, range) => {
    const declared = rootPkg.dependencies[name] ?? 'missing';
    const locked = lockPackages['node_modules/' + name]?.version ?? 'missing';
    expect({
      declared,
      locked,
      meetsPeer: semver.satisfies(locked, range),
      meetsDeclared: semver.satisfies(locked, declared),
    }).toEqual({ declared, locked, meetsPeer: true, meetsDeclared: true });
  });
});

describe('media-worker packages used by the root test run', () => {
  const worker = readJson('services/media-worker/package.json');

  it.each(['express', 'express-rate-limit'])(
    '%s has the same range in both package.json files',
    name => {
      expect(worker.dependencies[name]).toBeTruthy();
      expect(rootPkg.devDependencies[name]).toBe(worker.dependencies[name]);
    }
  );
});
