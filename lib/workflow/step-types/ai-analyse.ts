import type { WorkflowStepDefinition, StepContext, StepResult } from '../types';
import { logger } from '@/lib/logger';
import { z } from 'zod';
import { completePlatformText } from '@/lib/ai/platform-text';
import { parseModelJson } from '@/lib/ai/parse-model-json';

const ANALYSIS_SHAPE = z.object({
  analysis: z.string().trim().min(1),
  score: z.number().min(0).max(10),
  reasoning: z.string().default(''),
});

export async function execute(
  stepDef: WorkflowStepDefinition,
  context: StepContext
): Promise<StepResult> {
  try {
    const lastOutput = context.priorOutputs[context.priorOutputs.length - 1];
    const contentToAnalyse = lastOutput?.output
      ? JSON.stringify(lastOutput.output)
      : 'No prior content';
    const prompt = `Analyse this content and return JSON with keys: analysis (string), score (0-10), reasoning (string).\n\nContent:\n${contentToAnalyse}`;
    const { content: rawContent } = await completePlatformText({
      prompt,
      maxTokens: 1024,
    });
    // No readable score means the step failed. It never invents one.
    const { analysis, score, reasoning } = parseModelJson(
      rawContent,
      ANALYSIS_SHAPE
    );
    return {
      success: true,
      output: { analysis, score, reasoning },
      confidenceScore: Math.min(0.95, 0.6 + (score / 10) * 0.35),
    };
  } catch (err) {
    logger.error('ai-analyse step failed', {
      error: err,
      stepName: stepDef.name,
    });
    return {
      success: false,
      error: err instanceof Error ? err.message : 'AI analysis failed',
      terminal: false,
    };
  }
}
