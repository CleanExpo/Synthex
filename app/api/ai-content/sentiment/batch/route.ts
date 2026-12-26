/**
 * Batch Sentiment Analysis API Route
 *
 * @description Analyze multiple texts in batch:
 * - POST: Batch analyze texts
 *
 * ENVIRONMENT VARIABLES REQUIRED:
 * - DATABASE_URL: PostgreSQL connection (CRITICAL)
 * - JWT_SECRET: Token signing key (CRITICAL)
 * - A platform AI key (see lib/ai/platform-keys.ts)
 *
 * FAILURE MODE: Returns partial results on individual failures
 */

import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/rate-limit/rate-limiter';
import { prisma } from '@/lib/prisma';
import {
  APISecurityChecker,
  DEFAULT_POLICIES,
} from '@/lib/security/api-security-checker';
import { z } from 'zod';
import { requireApiKey } from '@/lib/middleware/require-api-key';
import { logger } from '@/lib/logger';
import { hasPlatformAIKey } from '@/lib/ai/platform-keys';
import { completePlatformText } from '@/lib/ai/platform-text';
import { parseModelJson } from '@/lib/ai/parse-model-json';

// ============================================================================
// VALIDATION SCHEMAS
// ============================================================================

const batchAnalyzeSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        text: z.string().min(1).max(5000),
        contentType: z
          .enum(['post', 'comment', 'campaign', 'text'])
          .default('text'),
        contentId: z.string().optional(),
        platform: z.string().optional(),
      })
    )
    .min(1)
    .max(50),
  updateComments: z.boolean().default(true),
});

// ============================================================================
// TYPES
// ============================================================================

/** Emotion analysis result */
interface EmotionResult {
  emotion: string;
  intensity: number;
}

interface BatchResult {
  id?: string;
  contentId?: string;
  sentiment: string;
  score: number;
  confidence: number;
  emotions: EmotionResult[];
  error?: string;
}

/** Sentiment analysis result */
interface SentimentResult {
  sentiment: string;
  score: number;
  confidence: number;
  emotions: EmotionResult[];
}

/** Extended prisma client for sentiment operations */
interface PrismaWithSentiment {
  sentimentAnalysis?: {
    createMany: (args: Record<string, unknown>) => Promise<{ count: number }>;
  };
  contentComment?: {
    update: (args: Record<string, unknown>) => Promise<unknown>;
  };
}

// ============================================================================
// SENTIMENT ANALYSIS (Simplified for batch)
// ============================================================================

/** The scores each label may carry, so a stored label and score agree. */
const SCORE_FITS: Record<string, (score: number) => boolean> = {
  positive: score => score > 0,
  negative: score => score < 0,
  neutral: score => Math.abs(score) <= 20,
  mixed: score => Math.abs(score) <= 50,
};

const BATCH_SHAPE = z.array(
  z
    .object({
      index: z.number().int().min(0),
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
    })
    .refine(r => SCORE_FITS[r.sentiment](r.score), 'label and score disagree')
);

/** `model` names what actually scored the texts, so a fallback is not stored as AI. */
async function analyzeBatch(
  texts: string[]
): Promise<{ results: SentimentResult[]; model: string }> {
  const byRules = () => ({
    results: texts.map(text => analyzeWithRules(text)),
    model: 'rule-based',
  });
  if (!hasPlatformAIKey() || texts.length > 20) {
    // Use rule-based for large batches or no API key
    return byRules();
  }

  try {
    // Batch request to AI
    const { content, model } = await completePlatformText({
      system: `Analyze sentiment for multiple texts. For each text, return:
- index: the index given with that text
- sentiment: "positive", "neutral", "negative", or "mixed"
- score: -100 to 100. Above 0 for positive, below 0 for negative, -20 to 20 for neutral, -50 to 50 for mixed
- confidence: 0 to 1
- emotions: array of { emotion, intensity }, intensity 0 to 1

Return a JSON array with one result per input text. Return ONLY valid JSON array.`,
      prompt: JSON.stringify(
        texts.map((t, i) => ({ index: i, text: t.substring(0, 500) }))
      ),
      temperature: 0.2,
      maxTokens: 2000,
    });

    const rows = parseModelJson(content, BATCH_SHAPE);
    const byIndex = new Map(rows.map(row => [row.index, row]));
    if (rows.length !== texts.length || byIndex.size !== texts.length) {
      throw new Error('AI did not answer once for each text');
    }
    const results = texts.map((_, i) => {
      const row = byIndex.get(i);
      if (!row) throw new Error(`AI gave no answer for text ${i}`);
      const { index: _index, ...result } = row;
      return result;
    });
    return { results, model };
  } catch (error) {
    logger.error('Batch AI analysis failed:', error);
    return byRules();
  }
}

/**
 * Rule-based sentiment analysis
 */
function analyzeWithRules(text: string): SentimentResult {
  const lowerText = text.toLowerCase();

  const positiveWords = [
    'love',
    'great',
    'amazing',
    'awesome',
    'excellent',
    'fantastic',
    'wonderful',
    'happy',
    'excited',
    'best',
    'good',
    'brilliant',
  ];
  const negativeWords = [
    'hate',
    'terrible',
    'awful',
    'horrible',
    'bad',
    'worst',
    'disappointing',
    'sad',
    'angry',
    'frustrated',
    'poor',
    'fail',
  ];

  let positiveCount = 0;
  let negativeCount = 0;

  for (const word of positiveWords) {
    if (lowerText.includes(word)) positiveCount++;
  }
  for (const word of negativeWords) {
    if (lowerText.includes(word)) negativeCount++;
  }

  const total = positiveCount + negativeCount;
  let score = 0;
  let sentiment = 'neutral';

  if (total > 0) {
    score = ((positiveCount - negativeCount) / total) * 100;
    if (positiveCount > 0 && negativeCount > 0) {
      sentiment = 'mixed';
    } else if (score > 20) {
      sentiment = 'positive';
    } else if (score < -20) {
      sentiment = 'negative';
    }
  }

  const emotions: { emotion: string; intensity: number }[] = [];
  if (lowerText.match(/happy|joy|excited/))
    emotions.push({ emotion: 'joy', intensity: 0.7 });
  if (lowerText.match(/sad|disappointed/))
    emotions.push({ emotion: 'sadness', intensity: 0.7 });
  if (lowerText.match(/angry|frustrated/))
    emotions.push({ emotion: 'anger', intensity: 0.7 });

  return {
    sentiment,
    score: Math.round(score),
    confidence: total > 2 ? 0.6 : 0.4,
    emotions,
  };
}

// ============================================================================
// POST /api/ai-content/sentiment/batch
// Batch analyze texts
// ============================================================================

async function _handlePost(request: NextRequest) {
  return requireApiKey(
    request,
    async () => {
      try {
        // Security check
        const security = await APISecurityChecker.check(
          request,
          DEFAULT_POLICIES.AUTHENTICATED_WRITE
        );

        if (!security.allowed) {
          return APISecurityChecker.createSecureResponse(
            { error: security.error },
            401
          );
        }

        const userId = security.context.userId!;
        const body = await request.json();

        // Validate input
        const validation = batchAnalyzeSchema.safeParse(body);
        if (!validation.success) {
          return NextResponse.json(
            { error: 'Invalid input', details: validation.error.issues },
            { status: 400 }
          );
        }

        const { items, updateComments } = validation.data;

        // Analyze all texts
        const texts = items.map(item => item.text);
        const { results: sentiments, model } = await analyzeBatch(texts);

        // Build results and store
        const results: BatchResult[] = [];
        const commentUpdates: {
          id: string;
          sentiment: string;
          score: number;
          emotions: EmotionResult[];
        }[] = [];

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const sentiment = sentiments[i];

          results.push({
            id: item.id,
            contentId: item.contentId,
            sentiment: sentiment.sentiment,
            score: sentiment.score,
            confidence: sentiment.confidence,
            emotions: sentiment.emotions,
          });

          // Queue comment updates
          if (
            updateComments &&
            item.contentType === 'comment' &&
            item.contentId
          ) {
            commentUpdates.push({
              id: item.contentId,
              sentiment: sentiment.sentiment,
              score: sentiment.score,
              emotions: sentiment.emotions,
            });
          }
        }

        // Batch store analyses
        const analysesToCreate = items.map((item, i) => ({
          userId,
          contentType: item.contentType,
          contentId: item.contentId,
          text: item.text.substring(0, 2000),
          sentiment: sentiments[i].sentiment,
          score: sentiments[i].score,
          confidence: sentiments[i].confidence,
          emotions: sentiments[i].emotions,
          platform: item.platform,
          model,
        }));

        await (prisma as unknown as PrismaWithSentiment).sentimentAnalysis
          ?.createMany({
            data: analysesToCreate,
          })
          .catch((err: unknown) => {
            logger.error('Failed to store batch analyses:', err);
          });

        // Update comments with sentiment
        if (commentUpdates.length > 0) {
          for (const update of commentUpdates) {
            await (prisma as unknown as PrismaWithSentiment).contentComment
              ?.update({
                where: { id: update.id },
                data: {
                  sentiment: update.sentiment,
                  sentimentScore: update.score,
                  emotions: update.emotions,
                },
              })
              .catch(() => {
                // Ignore individual update failures
              });
          }
        }

        // Calculate summary statistics
        const summary = {
          total: results.length,
          positive: results.filter(r => r.sentiment === 'positive').length,
          neutral: results.filter(r => r.sentiment === 'neutral').length,
          negative: results.filter(r => r.sentiment === 'negative').length,
          mixed: results.filter(r => r.sentiment === 'mixed').length,
          avgScore: Math.round(
            results.reduce((sum, r) => sum + r.score, 0) / results.length
          ),
          avgConfidence:
            Math.round(
              (results.reduce((sum, r) => sum + r.confidence, 0) /
                results.length) *
                100
            ) / 100,
        };

        return NextResponse.json({
          results,
          summary,
          processedAt: new Date().toISOString(),
        });
      } catch (error) {
        logger.error('Batch sentiment analysis error:', error);
        return NextResponse.json(
          { error: 'Failed to analyze batch' },
          { status: 500 }
        );
      }
    },
    { allowWithoutKey: true }
  );
}

// Node.js runtime required for AI calls
export const runtime = 'nodejs';

// RA-3024 — rate-limited wrapper around the existing handler.
export async function POST(request: NextRequest) {
  return withRateLimit(request, async () => _handlePost(request));
}
