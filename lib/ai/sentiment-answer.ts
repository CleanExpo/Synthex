/**
 * The shape a model's sentiment answer must have before it is saved, and the
 * wording that asks for it. Shared by the single and batch routes.
 */

import { z } from 'zod';

export const SENTIMENT_RULES = `- sentiment: "positive", "neutral", "negative", or "mixed"
- score: -100 to 100. Above 0 for positive, below 0 for negative, -20 to 20 for neutral, -50 to 50 for mixed
- confidence: 0 to 1
- emotions: array of { emotion, intensity }, intensity 0 to 1`;

/** The scores each label may carry, so a stored label and score agree. */
const SCORE_FITS: Record<string, (score: number) => boolean> = {
  positive: score => score > 0,
  negative: score => score < 0,
  neutral: score => Math.abs(score) <= 20,
  mixed: score => Math.abs(score) <= 50,
};

export const sentimentFields = {
  sentiment: z.enum(['positive', 'neutral', 'negative', 'mixed']),
  score: z.number().min(-100).max(100),
  confidence: z.number().min(0).max(1),
  emotions: z
    .array(
      z.object({
        emotion: z.string().trim().min(1),
        intensity: z.number().min(0).max(1),
      })
    )
    .default([]),
};

export const labelFitsScore = (answer: {
  sentiment: string;
  score: number;
}): boolean => SCORE_FITS[answer.sentiment](answer.score);

export const LABEL_SCORE_MESSAGE = 'label and score disagree';
