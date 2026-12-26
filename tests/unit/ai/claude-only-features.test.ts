/** @jest-environment node */
/**
 * With Claude as the only AI key, these features ask for a model Claude has
 * (SYN-1509). Each names a model from another vendor or in OpenRouter's form;
 * the fake below answers as Claude's API does and refuses names it lacks.
 */
const mockSent: string[] = [];
let mockAnswer = 'Claude wrote this';
jest.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {}
  class Client {
    apiKey: string;
    static APIError = APIError;
    constructor(o: { apiKey: string }) {
      this.apiKey = o.apiKey;
    }
    messages = {
      create: async ({ model }: { model: string }) => {
        if (!/^claude-[a-z]+-\d[\d-]*$/.test(model)) {
          throw new APIError(`model: ${model} not found`);
        }
        mockSent.push(model);
        return {
          id: 'm',
          model,
          content: [{ type: 'text', text: mockAnswer }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        };
      },
    };
  }
  return { __esModule: true, default: Client };
});
jest.mock('@/lib/logger', () => ({
  logger: {
    warn: () => undefined,
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  },
}));
jest.mock('@/lib/pipelines/track-cost', () => ({
  trackPipelineCost: async () => undefined,
}));
jest.mock('@/lib/ai/prompt-layer-builder', () => ({
  buildLayeredPrompt: async () => ({ systemPrompt: '' }),
}));

import { enhancePrompt } from '@/lib/services/ai/video/prompt-enhancer';
import { createLlmEntailmentScorer } from '@/lib/evidence/entailment';
import { execute as generateStep } from '@/lib/workflow/step-types/ai-generate';
import { routedCall } from '@/lib/ai/model-router';
import { getAIProvider } from '@/lib/ai/providers';

const NAMES = [
  'AI_PROVIDER',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GOOGLE_AI_API_KEY',
];
const saved = Object.fromEntries(NAMES.map(n => [n, process.env[n]]));
beforeEach(() => {
  for (const n of NAMES) delete process.env[n];
  process.env.ANTHROPIC_API_KEY = 'fixture';
  mockSent.length = 0;
  mockAnswer = 'Claude wrote this';
});
afterAll(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
});

it('a video idea is expanded, not returned as it was typed', async () => {
  expect(await enhancePrompt('Ocean')).toBe('Claude wrote this');
});

it('a workflow writing step writes', async () => {
  const result = await generateStep(
    { name: 's' } as never,
    { priorOutputs: [] } as never
  );
  expect(result.success).toBe(true);
});

it('evidence is judged, not marked "unverifiable" because the call failed', async () => {
  mockAnswer =
    '{"stance":"supports","confidence":0.9,"rationale":"It says so"}';
  const [scored] = await createLlmEntailmentScorer().scoreSources({
    claimId: 'c',
    claimStatement: 'Water damage needs drying',
    orgId: 'o',
    sources: [{ url: 'https://example.com', excerpt: 'It needs drying' }],
  } as never);
  expect(scored).toMatchObject({ stance: 'supports', confidence: 0.9 });
  expect(mockSent).toHaveLength(1);
});

it.each([
  'caption_generation',
  'hashtag_scoring',
  'advisor_synthesis',
] as const)(
  'a routed %s call is answered by its first tier',
  async taskType => {
    const text = await routedCall({
      task: { taskType, inputTokenEstimate: 1, qualityThreshold: 'medium' },
      execute: async model =>
        (
          await getAIProvider().complete({
            model,
            messages: [{ role: 'user', content: 'x' }],
          })
        ).choices[0].message.content,
    });
    expect(text).toBe('Claude wrote this');
    expect(mockSent).toHaveLength(1);
  }
);
