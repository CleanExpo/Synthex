import type { WorkflowStepDefinition, StepContext, StepResult } from '../types';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { completePlatformText } from '@/lib/ai/platform-text';
import { parseModelJson } from '@/lib/ai/parse-model-json';

const ENRICHED_SHAPE = z.object({
  enrichedContent: z.string().trim().min(1),
  additions: z.unknown().optional(),
});

export async function execute(
  stepDef: WorkflowStepDefinition,
  context: StepContext
): Promise<StepResult> {
  try {
    const lastOutput = context.priorOutputs[context.priorOutputs.length - 1];
    const baseContent = lastOutput?.output
      ? JSON.stringify(lastOutput.output)
      : '';
    const prompt = `Enrich this content with hashtags, CTAs, and metadata. Return JSON with: enrichedContent (string), additions (object with hashtags array, cta string).\n\nContent:\n${baseContent}`;
    const { content: rawContent } = await completePlatformText({
      prompt,
      maxTokens: 1024,
    });
    // Plain prose is itself the enriched text. Broken JSON is a failed step.
    const { enrichedContent, additions } = rawContent.includes('{')
      ? parseModelJson(rawContent, ENRICHED_SHAPE)
      : { enrichedContent: rawContent, additions: {} };
    return {
      success: true,
      output: { enrichedContent, additions: additions ?? {} },
      confidenceScore: 0.88,
    };
  } catch (err) {
    logger.error('ai-enrich step failed', {
      error: err,
      stepName: stepDef.name,
    });
    return {
      success: false,
      error: err instanceof Error ? err.message : 'AI enrichment failed',
      terminal: false,
    };
  }
}
