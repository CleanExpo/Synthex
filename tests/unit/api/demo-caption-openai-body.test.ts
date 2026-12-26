/**
 * @jest-environment node
 *
 * SYN-1504 — the demo caption route calls OpenAI with a raw fetch, so it must
 * send the same gpt-6-luna body the provider sends: reasoning off,
 * max_completion_tokens instead of max_tokens, and no temperature.
 * Sources are quoted in tests/unit/lib/ai/providers/openai-request-body.test.ts.
 *
 * fetch is mocked. No network call is made.
 */
import { NextRequest } from 'next/server';

jest.mock('@/lib/rate-limit', () => ({
  aiGeneration: (_req: unknown, fn: () => unknown) => fn(),
  withRateLimit: (_req: unknown, fn: () => unknown) => fn(),
}));

import { POST } from '@/app/api/demo/caption/route';

describe('SYN-1504 demo caption OpenAI body', () => {
  const ORIGINAL_ENV = process.env;
  const ORIGINAL_FETCH = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env = { ...ORIGINAL_ENV, OPENAI_API_KEY: 'sk-test-not-real' };
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_MODEL_FAST;
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
    global.fetch = ORIGINAL_FETCH;
  });

  it('sends the gpt-6-luna body and reports the model it used', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'A caption.' } }] }),
    });

    const res = await POST(
      new NextRequest('http://localhost/api/demo/caption', {
        method: 'POST',
        body: JSON.stringify({ businessName: 'Harbour Cafe' }),
        headers: { 'Content-Type': 'application/json' },
      })
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(init.body);
    expect(body).toStrictEqual({
      model: 'gpt-6-luna',
      messages: [expect.objectContaining({ role: 'user' })],
      reasoning_effort: 'none',
      max_completion_tokens: 200,
    });

    const json = await res.json();
    expect(json).toMatchObject({ caption: 'A caption.', model: 'gpt-6-luna' });
  });

  it('leaves the OpenRouter fallback body unchanged (not an OpenAI call)', async () => {
    delete process.env.OPENAI_API_KEY;
    process.env.OPENROUTER_API_KEY = 'or-test-not-real';
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'A caption.' } }] }),
    });

    await POST(
      new NextRequest('http://localhost/api/demo/caption', {
        method: 'POST',
        body: JSON.stringify({ businessName: 'Harbour Cafe' }),
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(JSON.parse(init.body)).toStrictEqual({
      model: 'meta-llama/llama-3.3-70b-instruct:free',
      messages: [expect.objectContaining({ role: 'user' })],
      max_tokens: 200,
      temperature: 0.8,
    });
  });
});
