/**
 * Startup says so when the platform has no AI key at all, and stays quiet when
 * it has any one of them.
 */
import { getEnvStatus, validateEnvironment } from '@/lib/env-check';
import { PLATFORM_AI_KEY_NAMES } from '@/lib/ai/platform-keys';

const saved = { ...process.env };
beforeEach(() => {
  for (const name of PLATFORM_AI_KEY_NAMES) delete process.env[name];
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  process.env = { ...saved };
});
const warned = () =>
  [validateEnvironment(), getEnvStatus()].map(r =>
    r.warnings.some(w => w.includes('AI provider'))
  );

it('warns when there is no AI key', () => {
  expect(warned()).toEqual([true, true]);
});

it.each([...PLATFORM_AI_KEY_NAMES])('%s alone is enough', name => {
  process.env[name] = 'fixture';
  expect(warned()).toEqual([false, false]);
});
