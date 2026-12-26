/**
 * Features that used to need an OpenRouter key of their own must work when the
 * platform holds only a Claude key, and a user's OpenRouter key must never be
 * sent anywhere but OpenRouter. Network and SDK are the faked boundary.
 */
const claudeCreate = jest.fn();
const claudeKeys: string[] = [];
jest.mock('@anthropic-ai/sdk', () => {
  class Client {
    apiKey: string;
    messages = { create: (...a: unknown[]) => claudeCreate(...a) };
    static APIError = class extends Error {};
    constructor(o: { apiKey: string }) {
      this.apiKey = o.apiKey;
      claudeKeys.push(o.apiKey);
    }
  }
  return { __esModule: true, default: Client };
});
const post = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: {
    post: (...a: unknown[]) => post(...a),
    isAxiosError: () => false,
  },
}));
jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

import { completePlatformText } from '@/lib/ai/platform-text';
import { generatePressRelease } from '@/lib/pr/ai-generator';
import { generateNomination } from '@/lib/awards/nomination-writer';
import { execute as enrich } from '@/lib/workflow/step-types/ai-enrich';
import { execute as analyse } from '@/lib/workflow/step-types/ai-analyse';
import { optimizePrompt } from '@/lib/workflow/intelligence/prompt-optimizer';
import { ContentVariationsService } from '@/lib/ai/content-variations';

const NAMES = [
  'AI_PROVIDER',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GOOGLE_AI_API_KEY',
];
const saved = Object.fromEntries(NAMES.map(n => [n, process.env[n]]));
const fetchSpy = jest.fn();
const realFetch = global.fetch;

const claudeSays = (text: string) =>
  claudeCreate.mockResolvedValue({
    id: 'm',
    model: 'claude-haiku-4-5-20251001',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
  });

beforeEach(() => {
  claudeCreate.mockReset();
  for (const n of NAMES) delete process.env[n];
  claudeKeys.length = 0;
  global.fetch = fetchSpy as unknown as typeof fetch;
});
afterEach(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  global.fetch = realFetch;
});

describe('with only a Claude key', () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'platform-claude';
  });

  it('answers through Claude and calls nobody else', async () => {
    claudeSays('Hello');
    await expect(
      completePlatformText({ prompt: 'Hi', maxTokens: 50 })
    ).resolves.toEqual({
      content: 'Hello',
      model: 'claude-haiku-4-5-20251001',
    });
    expect(post).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an empty answer is an error, not a blank result', async () => {
    claudeSays('  ');
    await expect(
      completePlatformText({ prompt: 'Hi', maxTokens: 50 })
    ).rejects.toThrow('empty');
  });

  it('gives up at the time limit', async () => {
    claudeCreate.mockReturnValue(new Promise(() => undefined));
    await expect(
      completePlatformText({ prompt: 'Hi', maxTokens: 50, timeoutMs: 20 })
    ).rejects.toThrow('20 ms');
    // The SDK is told to stop, so it cannot retry an answer nobody wants.
    const [, options] = claudeCreate.mock.calls[0];
    expect(options.signal.aborted).toBe(true);
  });

  it('a nomination with an empty body is not accepted as written by AI', async () => {
    claudeSays('{"title":"T","body":" "}');
    const nomination = await generateNomination({
      award: { name: 'A', category: 'C', organizer: 'O' },
      brand: { canonicalName: 'B', description: 'D' },
    } as unknown as Parameters<typeof generateNomination>[0]);
    expect(nomination.isAiGenerated).toBe(false);
    expect(nomination.body).toContain('B is proud');
  });

  it('workflow analysis reads a fenced score, and fails instead of inventing one', async () => {
    const ctx = { priorOutputs: [] } as unknown as Parameters<
      typeof analyse
    >[1];
    const def = { name: 's' } as unknown as Parameters<typeof analyse>[0];
    claudeSays('```json\n{"analysis":"OK","score":9,"reasoning":"yes"}\n```');
    const good = await analyse(def, ctx);
    expect(good.output).toEqual({
      analysis: 'OK',
      score: 9,
      reasoning: 'yes',
    });
    expect(good.confidenceScore).toBeCloseTo(0.915);
    for (const bad of [
      '{"analysis":"OK","score":-100}',
      '{"analysis":"OK"}',
      'I would say nine.',
    ]) {
      claudeSays(bad);
      expect((await analyse(def, ctx)).success).toBe(false);
    }
  });

  it('workflow enrichment keeps plain prose and unwraps fenced JSON', async () => {
    const ctx = { priorOutputs: [] } as unknown as Parameters<typeof enrich>[1];
    const def = { name: 's' } as unknown as Parameters<typeof enrich>[0];
    claudeSays('Better words');
    expect((await enrich(def, ctx)).output).toEqual({
      enrichedContent: 'Better words',
      additions: {},
    });
    claudeSays('```json\n{"enrichedContent":"X","additions":{"a":1}}\n```');
    expect((await enrich(def, ctx)).output).toEqual({
      enrichedContent: 'X',
      additions: { a: 1 },
    });
    claudeSays('{"enrichedContent":');
    expect((await enrich(def, ctx)).success).toBe(false);
  });

  it('press release, nomination, workflow steps, optimiser and variations all write', async () => {
    claudeSays('{"title":"T","summary":"S","body":"B","keyPoints":["k"]}');
    const pr = await generatePressRelease({
      brandName: 'B',
      topic: 'T',
      angle: 'a',
      keyFacts: [],
    } as unknown as Parameters<typeof generatePressRelease>[0]);
    expect(JSON.stringify(pr)).toContain('"T"');
    expect(claudeCreate).toHaveBeenCalledTimes(1);

    const nomination = await generateNomination({
      award: { name: 'A', category: 'C', organizer: 'O' },
      brand: { canonicalName: 'B', description: 'D' },
    } as unknown as Parameters<typeof generateNomination>[0]);
    expect(nomination.isAiGenerated).toBe(true);

    const ctx = { priorOutputs: [] } as unknown as Parameters<typeof enrich>[1];
    const def = { name: 's' } as unknown as Parameters<typeof enrich>[0];
    claudeSays('{"enrichedContent":"E"}');
    expect((await enrich(def, ctx)).success).toBe(true);
    claudeSays('{"analysis":"A","score":7}');
    expect((await analyse(def, ctx)).success).toBe(true);

    claudeSays('{"suggestedPrompt":"better","rationale":"r"}');
    expect((await optimizePrompt('old', [], [])).suggestedPrompt).toBe(
      'better'
    );

    claudeSays('A fresh caption');
    const variations = await new ContentVariationsService().generateVariations({
      originalContent: 'x',
      platform: 'linkedin',
      count: 1,
    } as unknown as Parameters<
      ContentVariationsService['generateVariations']
    >[0]);
    expect(variations[0].content).toContain('A fresh caption');
    expect(post).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("a user's own OpenRouter key", () => {
  it('goes to OpenRouter only, on the same Haiku model as before', async () => {
    process.env.ANTHROPIC_API_KEY = 'platform-claude';
    post.mockResolvedValue({
      data: { choices: [{ message: { content: 'Hi' } }], model: 'm' },
    });
    await completePlatformText({
      prompt: 'Hi',
      maxTokens: 50,
      openRouterKey: 'users-own',
    });
    const [url, body, options] = post.mock.calls[0];
    expect(url).toMatch(/^https:\/\/openrouter\.ai\//);
    expect(body.model).toBe('anthropic/claude-haiku-4-5');
    expect(options.headers.Authorization).toBe('Bearer users-own');
    expect(claudeCreate).not.toHaveBeenCalled();
    expect(claudeKeys).not.toContain('users-own');
  });
});
