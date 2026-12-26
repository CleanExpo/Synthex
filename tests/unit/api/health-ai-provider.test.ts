/**
 * @jest-environment node
 *
 * /api/health/ai must test the provider Synthex would call. It used to look
 * for OpenAI or OpenRouter only, so a Claude-only platform read as broken.
 */
jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
import { GET } from '@/app/api/health/ai/route';

const NAMES = [
  'AI_PROVIDER',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GOOGLE_AI_API_KEY',
];
const saved = Object.fromEntries(NAMES.map(n => [n, process.env[n]]));
const realFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  for (const n of NAMES) delete process.env[n];
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  global.fetch = realFetch;
});

it('checks Claude, with the header Claude expects', async () => {
  process.env.ANTHROPIC_API_KEY = 'platform-claude';
  process.env.AI_PROVIDER = 'openai';
  fetchMock.mockResolvedValue({ ok: true });
  const res = await GET();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    status: 'healthy',
    provider: 'anthropic',
  });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('https://api.anthropic.com/v1/models');
  expect(init.headers['x-api-key']).toBe('platform-claude');
});

it('a refused key reads unhealthy, and the key is not in the answer', async () => {
  process.env.ANTHROPIC_API_KEY = 'platform-claude';
  fetchMock.mockResolvedValue({
    ok: false,
    status: 401,
    statusText: 'Unauthorized',
  });
  const res = await GET();
  expect(res.status).toBe(503);
  expect(JSON.stringify(await res.json())).not.toContain('platform-claude');
});

it('no key at all reads unhealthy without calling anyone', async () => {
  const res = await GET();
  expect(res.status).toBe(503);
  expect(fetchMock).not.toHaveBeenCalled();
});
