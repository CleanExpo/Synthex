/**
 * SYN-1504 — exact request body sent to OpenAI for the replacement model.
 *
 * OpenAI shuts gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini on 14/01/2027 and
 * names gpt-6-luna as the replacement
 * (https://developers.openai.com/api/docs/deprecations, read 25/12/2026).
 *
 * What gpt-6-luna accepts, from OpenAI's own pages (read 25/12/2026):
 * - Chat reference (https://developers.openai.com/api/reference/resources/chat):
 *   "`max_tokens` is deprecated. ... To set a limit, remove `max_tokens` and set
 *   `max_completion_tokens` to a positive integer." Also: "Omit `stop` for models
 *   that do not support stop sequences, including `gpt-6.3-astra` and `gpt-6-luna`."
 * - Migration quickstart
 *   (https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra.md):
 *   "GPT-6 Sol and GPT-6 Luna support function calling in Chat Completions only
 *   with `reasoning_effort: "none"`." and "When reasoning effort is not `none`,
 *   remove `temperature`, `top_p`, and `top_logprobs`."
 * - max_completion_tokens counts reasoning tokens as well as visible output, so
 *   reasoning is switched off (`none`) to keep the old non-reasoning behaviour and
 *   stop a small cap being spent before any caption text is written.
 * - Whether gpt-6-luna accepts temperature, top_p or the penalties at effort
 *   `none` is not stated, so they are not sent. The one real call (left open in
 *   SYN-1504) is what confirms the body.
 *
 * The `openai` SDK is mocked. No network call is made.
 */

const mockChatCreate = jest.fn();

jest.mock('openai', () => {
  class APIError extends Error {
    status = 500;
  }
  class OpenAI {
    chat = { completions: { create: mockChatCreate } };
  }
  return { __esModule: true, default: OpenAI, APIError };
});

jest.mock('@/lib/services/ai/image-generation', () => ({
  generateImage: jest.fn(),
}));

import { OpenAIProvider } from '@/lib/ai/providers/openai-provider';

const TIERS = [
  'fast',
  'balanced',
  'creative',
  'premium',
  'code',
  'free',
] as const;
const OVERRIDES = TIERS.map(t => `OPENAI_MODEL_${t.toUpperCase()}`);

const MESSAGES = [
  { role: 'system' as const, content: 'You write captions.' },
  { role: 'user' as const, content: 'Write one.' },
];

/** Every sampling and limit field a caller can set today. */
const CALLER_OPTIONS = {
  temperature: 0.7,
  max_tokens: 400,
  top_p: 0.9,
  frequency_penalty: 0.3,
  presence_penalty: 0.2,
};

const LUNA_BODY = {
  model: 'gpt-6-luna',
  messages: MESSAGES,
  reasoning_effort: 'none',
  max_completion_tokens: 400,
};

function completion() {
  return {
    id: 'chatcmpl-1',
    model: 'gpt-6-luna',
    choices: [
      { message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
    ],
  };
}

describe('SYN-1504 OpenAI request body', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ORIGINAL_ENV, OPENAI_API_KEY: 'sk-test-not-real' };
    for (const name of OVERRIDES) delete process.env[name];
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it.each(TIERS)(
    '%s tier defaults to gpt-6-luna and sends only what it accepts',
    async tier => {
      mockChatCreate.mockResolvedValueOnce(completion());
      const provider = new OpenAIProvider();
      expect(provider.models[tier]).toBe('gpt-6-luna');

      await provider.complete({
        model: provider.models[tier],
        messages: MESSAGES,
        ...CALLER_OPTIONS,
      });

      expect(mockChatCreate).toHaveBeenCalledTimes(1);
      expect(mockChatCreate.mock.calls[0][0]).toStrictEqual(LUNA_BODY);
    }
  );

  it('omits max_completion_tokens when the caller sets no limit', async () => {
    mockChatCreate.mockResolvedValueOnce(completion());
    await new OpenAIProvider().complete({
      model: 'gpt-6-luna',
      messages: MESSAGES,
    });
    expect(mockChatCreate.mock.calls[0][0]).toStrictEqual({
      model: 'gpt-6-luna',
      messages: MESSAGES,
      reasoning_effort: 'none',
    });
  });

  it('stream() sends the same gpt-6-luna body plus stream: true', async () => {
    mockChatCreate.mockResolvedValueOnce(
      (async function* () {
        yield { choices: [{ delta: { content: 'hi' } }] };
      })()
    );
    const chunks: string[] = [];
    for await (const c of new OpenAIProvider().stream({
      model: 'gpt-6-luna',
      messages: MESSAGES,
      ...CALLER_OPTIONS,
    })) {
      chunks.push(c);
    }
    expect(chunks).toEqual(['hi']);
    expect(mockChatCreate.mock.calls[0][0]).toStrictEqual({
      ...LUNA_BODY,
      stream: true,
    });
  });

  it('keeps the existing body for a model set by override (no silent change)', async () => {
    mockChatCreate.mockResolvedValueOnce(completion());
    await new OpenAIProvider().complete({
      model: 'gpt-4o-mini',
      messages: MESSAGES,
      ...CALLER_OPTIONS,
    });
    expect(mockChatCreate.mock.calls[0][0]).toStrictEqual({
      model: 'gpt-4o-mini',
      messages: MESSAGES,
      ...CALLER_OPTIONS,
    });
  });
});

describe('SYN-1504 campaign concept studio on the OpenAI fallback', () => {
  const ORIGINAL_ENV = process.env;

  beforeEach(() => mockChatCreate.mockReset());
  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('sends the gpt-6-luna body when OpenAI is the only platform key', async () => {
    process.env = { ...ORIGINAL_ENV, OPENAI_API_KEY: 'sk-test-not-real' };
    for (const name of [
      ...OVERRIDES,
      'AI_PROVIDER',
      'ANTHROPIC_API_KEY',
      'OPENROUTER_API_KEY',
      'GOOGLE_AI_API_KEY',
      'CAMPAIGN_CONCEPT_MAX_TOKENS',
    ]) {
      delete process.env[name];
    }
    mockChatCreate.mockRejectedValueOnce(new Error('stop after request'));

    let studio:
      | typeof import('@/lib/services/campaign-concept-studio')
      | undefined;
    jest.isolateModules(() => {
      studio = require('@/lib/services/campaign-concept-studio');
    });

    await expect(
      studio!.generateCampaignConceptStudio({
        campaignBrief: 'Spring launch for a local cafe',
        targetAudience: 'Local office workers',
        productDetails: 'Single-origin coffee and fresh pastries',
        tone: 'friendly',
        channels: ['instagram'],
      })
    ).rejects.toThrow();

    expect(mockChatCreate).toHaveBeenCalledTimes(1);
    const { messages, ...body } = mockChatCreate.mock.calls[0][0];
    expect(messages).toHaveLength(2);
    expect(body).toStrictEqual({
      model: 'gpt-6-luna',
      reasoning_effort: 'none',
      max_completion_tokens: 1400,
    });
  });
});
