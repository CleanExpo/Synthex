const mockComplete = jest.fn();
const mockGenerateImage = jest.fn();
const mockSystemGenerationContext = jest
  .fn()
  .mockReturnValue({ context: 'test' });

jest.mock('@/lib/ai/providers', () => ({
  getAIProvider: () => ({
    models: { balanced: 'claude-sonnet-5' },
    complete: (...args: unknown[]) => mockComplete(...args),
  }),
}));

jest.mock('@/lib/services/ai/image-generation', () => ({
  generateImage: (...args: unknown[]) => mockGenerateImage(...args),
}));

jest.mock('@/lib/ai/generation-context', () => ({
  systemGenerationContext: (...args: unknown[]) =>
    mockSystemGenerationContext(...args),
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

import { generateCampaignConceptStudio } from '@/lib/services/campaign-concept-studio';

const VALID_PAYLOAD = {
  campaignBrief: 'Launch our spring product campaign for professional teams.',
  targetAudience: 'Marketing managers at B2B companies.',
  productDetails:
    'An all-in-one campaign tool that saves hours per week on planning.',
  tone: 'confident' as const,
  channels: ['instagram', 'linkedin'] as const,
};

const AI_JSON = JSON.stringify({
  concept: {
    concept: 'Work smarter, not harder every day',
    positioning: 'The fastest way to launch campaigns at scale',
    valueProposition: 'Cut campaign prep time by 80% per sprint',
  },
  copyVariants: [
    {
      headline: 'Launch faster today',
      body: 'Stop wasting time on manual campaign setup and start generating results that matter.',
    },
    {
      headline: 'Ship more campaigns',
      body: 'Built for teams that need results without the operational overhead every week.',
    },
    {
      headline: 'Grow quicker now',
      body: 'AI-powered campaign tools so your team can focus entirely on strategy.',
    },
  ],
  launchChecklist: [
    'Review copy with legal voice guidelines',
    'Upload brand assets to asset library',
    'Schedule posts at peak engagement times',
    'Set up conversion tracking pixels',
  ],
  imagePrompts: [
    {
      channel: 'instagram',
      prompt: 'Hero shot of modern professional team at work',
    },
    {
      channel: 'linkedin',
      prompt: 'Executive reviewing campaign results on laptop',
    },
  ],
});

const IMAGE_OK = {
  imageUrl: 'https://example.com/image.png',
  imageBase64: undefined,
  error: undefined,
  metadata: { model: 'dall-e-3' },
};

function aiText(text: string) {
  return {
    choices: [{ message: { content: text } }],
    usage: { prompt_tokens: 100, completion_tokens: 300, total_tokens: 400 },
  };
}

describe('generateCampaignConceptStudio', () => {
  const originalKey = process.env.ANTHROPIC_API_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ANTHROPIC_API_KEY = 'test-key';

    mockGenerateImage.mockResolvedValue(IMAGE_OK);
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalKey;
  });

  describe('reading the answer', () => {
    it('uses the text the provider returned', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram', 'linkedin'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.concept.concept).toBe('Work smarter, not harder every day');
      expect(result.concept.positioning).toBe(
        'The fastest way to launch campaigns at scale'
      );
      expect(result.copyVariants).toHaveLength(3);
      expect(result.launchChecklist.length).toBeGreaterThanOrEqual(4);
    });

    it('strips markdown code fences from AI JSON output', async () => {
      const fenced = `\`\`\`json\n${AI_JSON}\n\`\`\``;
      mockComplete.mockResolvedValue(aiText(fenced));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram', 'linkedin'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.concept.valueProposition).toBe(
        'Cut campaign prep time by 80% per sprint'
      );
    });

    it('throws when the answer is empty', async () => {
      mockComplete.mockResolvedValue(aiText(''));

      await expect(
        generateCampaignConceptStudio(
          { ...VALID_PAYLOAD, channels: ['instagram'] },
          { userId: 'u1', organizationId: 'org1' }
        )
      ).rejects.toThrow('AI returned empty output.');
    });
  });

  describe('AI JSON validation', () => {
    it('throws a readable error when AI returns invalid JSON structure', async () => {
      const badJson = JSON.stringify({
        concept: { concept: 'x', positioning: 'y', valueProposition: 'z' },
        copyVariants: [{ headline: 'only one' }],
        launchChecklist: ['step one'],
        imagePrompts: [{ channel: 'instagram', prompt: 'test' }],
      });
      mockComplete.mockResolvedValue(aiText(badJson));

      await expect(
        generateCampaignConceptStudio(
          { ...VALID_PAYLOAD, channels: ['instagram'] },
          { userId: 'u1', organizationId: 'org1' }
        )
      ).rejects.toThrow('AI response validation failed:');
    });

    it('throws when AI returns unparseable text', async () => {
      mockComplete.mockResolvedValue(aiText('This is not JSON at all.'));

      await expect(
        generateCampaignConceptStudio(
          { ...VALID_PAYLOAD, channels: ['instagram'] },
          { userId: 'u1', organizationId: 'org1' }
        )
      ).rejects.toThrow();
    });
  });

  describe('image generation', () => {
    it('generates one image per requested channel', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram', 'linkedin'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(mockGenerateImage).toHaveBeenCalledTimes(2);
      expect(result.imagePrompts).toHaveLength(2);
      expect(result.imagePrompts[0].status).toBe('ready');
    });

    it('captures image failure per channel without throwing', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));
      mockGenerateImage.mockRejectedValue(
        new Error('Image service unavailable')
      );

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram', 'linkedin'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.imagePrompts.every(item => item.status === 'failed')).toBe(
        true
      );
      expect(result.imagePrompts[0].error).toBe('Image service unavailable');
    });

    it('marks channel failed when image service returns no URL', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));
      mockGenerateImage.mockResolvedValue({
        imageUrl: undefined,
        imageBase64: undefined,
        error: 'Blocked by content policy',
        metadata: { model: 'dall-e-3' },
      });

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.imagePrompts[0].status).toBe('failed');
      expect(result.imagePrompts[0].error).toBe('Blocked by content policy');
    });

    it('generates a fallback prompt when AI omits a requested channel', async () => {
      const jsonMissingLinkedin = JSON.stringify({
        concept: {
          concept: 'Work smarter and move faster every sprint',
          positioning: 'The fastest campaign launch tool on the market',
          valueProposition: 'Save 80% of prep time on every campaign sprint',
        },
        copyVariants: [
          {
            headline: 'Headline variant A',
            body: 'Body variant A is long enough to satisfy the minimum length validation requirement.',
          },
          {
            headline: 'Headline variant B',
            body: 'Body variant B is long enough to satisfy the minimum length validation requirement.',
          },
          {
            headline: 'Headline variant C',
            body: 'Body variant C is long enough to satisfy the minimum length validation requirement.',
          },
        ],
        launchChecklist: [
          'Review step detail one',
          'Review step detail two',
          'Review step detail three',
          'Review step detail four',
        ],
        imagePrompts: [
          { channel: 'instagram', prompt: 'Hero shot for instagram campaign' },
        ],
      });
      mockComplete.mockResolvedValue(aiText(jsonMissingLinkedin));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram', 'linkedin'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      const linkedinEntry = result.imagePrompts.find(
        item => item.channel === 'linkedin'
      );
      expect(linkedinEntry).toBeDefined();
      expect(linkedinEntry?.prompt.length).toBeGreaterThan(0);
    });
  });

  describe('response shape', () => {
    it('returns usage tokens from the answer', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.usage?.inputTokens).toBe(100);
      expect(result.usage?.outputTokens).toBe(300);
      expect(result.usage?.totalTokens).toBe(400);
    });

    it('includes model names in the response', async () => {
      mockComplete.mockResolvedValue(aiText(AI_JSON));

      const result = await generateCampaignConceptStudio(
        { ...VALID_PAYLOAD, channels: ['instagram'] },
        { userId: 'u1', organizationId: 'org1' }
      );

      expect(result.model.textModel).toBe('claude-sonnet-5');
      expect(typeof result.model.imageModel).toBe('string');
    });
  });

  describe('error paths', () => {
    it('throws when no platform AI key is set, even with nothing else wrong', async () => {
      for (const k of [
        'ANTHROPIC_API_KEY',
        'OPENAI_API_KEY',
        'OPENROUTER_API_KEY',
        'GOOGLE_AI_API_KEY',
      ])
        delete process.env[k];

      await expect(
        generateCampaignConceptStudio(
          { ...VALID_PAYLOAD, channels: ['instagram'] },
          { userId: 'u1', organizationId: 'org1' }
        )
      ).rejects.toThrow('AI is not connected.');
    });

    it('passes request schema validation before calling the AI', async () => {
      await expect(
        generateCampaignConceptStudio(
          {
            campaignBrief: 'too short',
            targetAudience: 'x',
            productDetails: 'y',
            tone: 'confident',
            channels: [],
          } as never,
          { userId: 'u1', organizationId: 'org1' }
        )
      ).rejects.toThrow();

      expect(mockComplete).not.toHaveBeenCalled();
    });
  });
});
