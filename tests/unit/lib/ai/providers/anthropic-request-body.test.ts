/**
 * What Synthex really sends to Claude.
 *
 * Sonnet 5 thinks unless told not to, and thinking counts toward max_tokens, so
 * a 300-token caption could come back empty. Haiku 4.5 refuses a request that
 * sets both temperature and top_p. Both are read from the SDK call itself.
 */
const create = jest.fn();
const stream = jest.fn();
jest.mock('@anthropic-ai/sdk', () => {
  class Client {
    apiKey: string;
    messages = {
      create: (...a: unknown[]) => create(...a),
      stream: (...a: unknown[]) => stream(...a),
    };
    static APIError = class extends Error {};
    constructor(o: { apiKey: string }) {
      this.apiKey = o.apiKey;
    }
  }
  return { __esModule: true, default: Client };
});
jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

import { AnthropicProvider } from '@/lib/ai/providers/anthropic-provider';

const messages = [{ role: 'user' as const, content: 'Write a caption' }];

beforeEach(() => {
  create.mockResolvedValue({
    id: 'm',
    model: 'x',
    content: [{ type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
  });
  stream.mockReturnValue((async function* () {})());
});

const sent = () => create.mock.calls[0][0] as Record<string, unknown>;

describe('AnthropicProvider request body', () => {
  it.each(['claude-sonnet-5', 'claude-opus-5'])(
    '%s: thinking is switched off unless the caller asks for it',
    async model => {
      await new AnthropicProvider('test-key').complete({ model, messages });
      expect(sent().thinking).toEqual({ type: 'disabled' });
    }
  );

  it('a caller that asks for thinking still gets it', async () => {
    await new AnthropicProvider('test-key').complete({
      model: 'claude-sonnet-5',
      messages,
      thinking: 'medium',
    });
    expect(sent().thinking).toEqual({ type: 'adaptive' });
  });

  it.each([
    'claude-haiku-4-5-20251001',
    'claude-opus-4-8',
    'claude-sonnet-5-5',
    'claude-sonnet-5-6',
  ])(
    '%s: the field is left out (off already, or "disabled" is refused)',
    async model => {
      await new AnthropicProvider('test-key').complete({ model, messages });
      expect(sent()).not.toHaveProperty('thinking');
    }
  );

  it('streams follow the same rule', async () => {
    const chunks = new AnthropicProvider('test-key').stream({
      model: 'claude-sonnet-5',
      messages,
    });
    for await (const _ of chunks);
    expect(stream.mock.calls[0][0].thinking).toEqual({ type: 'disabled' });
  });

  it.each([
    // Claude's own names go through untouched, new ones included.
    ['claude-sonnet-5', 'claude-sonnet-5'],
    ['claude-opus-5-6', 'claude-opus-5-6'],
    ['claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001'],
    // OpenRouter's names for the same models.
    ['anthropic/claude-sonnet-5', 'claude-sonnet-5'],
    ['anthropic/claude-opus-4.8', 'claude-opus-4-8'],
    ['anthropic/claude-haiku-4-5', 'claude-haiku-4-5-20251001'],
    ['anthropic/claude-sonnet-5:nitro', 'claude-sonnet-5'],
    // Another vendor's model, or a label: the nearest one we use, never dearer.
    ['google/gemini-2.5-flash', 'claude-haiku-4-5-20251001'],
    ['gpt-4o-mini', 'claude-haiku-4-5-20251001'],
    ['gpt-3.5-turbo', 'claude-haiku-4-5-20251001'],
    ['claude-haiku', 'claude-haiku-4-5-20251001'],
    ['gpt-4', 'claude-sonnet-5'],
    ['google/gemini-3.1-pro', 'claude-sonnet-5'],
    ['elite-model', 'claude-sonnet-5'],
    [undefined as unknown as string, 'claude-sonnet-5'],
    ['moonshotai/kimi-k2', 'claude-sonnet-5'],
    ['claude-opus', 'claude-sonnet-5'],
    ['auto', 'claude-sonnet-5'],
  ])('asked for %s, sends %s', async (requested, used) => {
    const provider = new AnthropicProvider('test-key');
    await provider.complete({ model: requested, messages });
    expect(sent().model).toBe(used);
    for await (const _ of provider.stream({ model: requested, messages }));
    expect(stream.mock.calls[0][0].model).toBe(used);
  });

  it('applies the rules of the model it sends, not the one it was asked for', async () => {
    await new AnthropicProvider('test-key').complete({
      model: 'auto',
      messages,
      temperature: 0.7,
    });
    expect(sent().thinking).toEqual({ type: 'disabled' });
    expect(sent()).not.toHaveProperty('temperature');
  });

  it('Haiku 4.5 is never sent temperature and top_p together', async () => {
    await new AnthropicProvider('test-key').complete({
      model: 'claude-haiku-4-5-20251001',
      messages,
      temperature: 0.8,
      top_p: 0.9,
    });
    expect(sent().temperature).toBe(0.8);
    expect(sent()).not.toHaveProperty('top_p');
  });
});
