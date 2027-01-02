/**
 * Onboarding — 90-Day Marketing Plan Service (SYN-23)
 *
 * Turns the 6-question onboarding answers into a personalised 90-day marketing
 * plan using the premium AI model (quality > speed here). Ported from the
 * archived route logic (.claude/archived/2026-03-13/onboarding-api/generate-plan)
 * into lib/ so the API route stays thin (app/api → lib → Prisma).
 *
 * Pure service: no auth, no DB. Given validated answers, returns a MarketingPlan
 * or throws PlanGenerationError. It never returns a stock plan (SYN-1458).
 */

import { z } from 'zod';
import { getAIProvider } from '@/lib/ai/providers';
import { logger } from '@/lib/logger';

// ============================================================================
// VALIDATION
// ============================================================================

export const goalsSchema = z.object({
  businessType: z.enum(['ecommerce', 'service', 'saas', 'personal', 'agency', 'nonprofit']),
  primaryGoal: z.enum(['awareness', 'leads', 'sales', 'community', 'thought', 'retention']),
  targetAudience: z.enum(['b2b', 'local', 'young', 'parents', 'consumers', 'global']),
  contentVolume: z.enum(['light', 'moderate', 'active', 'intensive']),
  budgetTier: z.enum(['bootstrap', 'starter', 'growth', 'scale']),
  biggestChallenge: z.enum(['time', 'ideas', 'engagement', 'reach', 'consistency', 'platforms']),
});

// ============================================================================
// TYPES
// ============================================================================

export type GoalsAnswers = z.infer<typeof goalsSchema>;

export interface PlatformRecommendation {
  name: string;
  priority: 'primary' | 'secondary';
  reason: string;
  contentTypes: string[];
  frequency: string;
}

export interface ContentPillar {
  name: string;
  description: string;
  examples: string[];
}

export interface MarketingPlan {
  headline: string;
  summary: string;
  platforms: PlatformRecommendation[];
  contentPillars: ContentPillar[];
  thirtyDayActions: string[];
  metrics: { name: string; target: string }[];
  estimatedTimePerWeek: string;
}

// ============================================================================
// LABEL MAPS — human-readable context passed to the AI prompt
// ============================================================================

const BUSINESS_TYPE_LABELS: Record<GoalsAnswers['businessType'], string> = {
  ecommerce: 'E-commerce (selling products online)',
  service: 'Service Business (professional services)',
  saas: 'SaaS / Software product',
  personal: 'Personal Brand / Creator',
  agency: 'Agency or Consultancy',
  nonprofit: 'Non-profit / Community Organisation',
};

const GOAL_LABELS: Record<GoalsAnswers['primaryGoal'], string> = {
  awareness: 'Brand Awareness — get more people to know the brand',
  leads: 'Lead Generation — attract new potential customers',
  sales: 'Drive Sales — convert audience into paying customers',
  community: 'Build Community — grow an engaged audience',
  thought: 'Thought Leadership — establish authority in the industry',
  retention: 'Customer Retention — keep existing customers engaged',
};

const AUDIENCE_LABELS: Record<GoalsAnswers['targetAudience'], string> = {
  b2b: 'B2B professionals — business owners and decision-makers',
  local: 'Local community — people in a specific city or region',
  young: 'Young Adults 18-35 — Millennials and Gen Z',
  parents: 'Parents and Families',
  consumers: 'General consumers — broad B2C demographics',
  global: 'Global / digital-first audience',
};

const VOLUME_LABELS: Record<GoalsAnswers['contentVolume'], string> = {
  light: '1-2 posts per week (sustainable cadence)',
  moderate: '3-4 posts per week (consistent presence)',
  active: '5-7 posts per week (daily posting)',
  intensive: 'Multiple posts per day (maximum visibility)',
};

const BUDGET_LABELS: Record<GoalsAnswers['budgetTier'], string> = {
  bootstrap: 'Bootstrapped — organic growth, no paid budget',
  starter: 'Starter — $1-500/month for targeted boosts',
  growth: 'Growth — $500-2,000/month for paid promotion',
  scale: 'Scale — $2,000+/month serious marketing investment',
};

const CHALLENGE_LABELS: Record<GoalsAnswers['biggestChallenge'], string> = {
  time: 'Not enough time to create content consistently',
  ideas: 'Running out of content ideas',
  engagement: 'Low engagement — posts get little interaction',
  reach: 'Limited reach — not getting in front of new people',
  consistency: 'Inconsistent results month to month',
  platforms: 'Overwhelmed managing too many platforms at once',
};

// ============================================================================
// WHAT A USABLE ANSWER LOOKS LIKE — everything the plan page shows
// ============================================================================

const text = z.string().trim().min(1);

const planSchema = z.object({
  headline: text,
  summary: text,
  platforms: z
    .array(
      z.object({
        name: text,
        priority: z
          .string()
          .trim()
          .toLowerCase()
          .pipe(z.enum(['primary', 'secondary'])),
        reason: text,
        contentTypes: z.array(text).min(1),
        frequency: text,
      })
    )
    .min(1)
    .transform(list => list.slice(0, 3)),
  contentPillars: z
    .array(
      z.object({
        name: text,
        description: text,
        examples: z.array(text).min(1),
      })
    )
    .min(1)
    .transform(list => list.slice(0, 3)),
  thirtyDayActions: z
    .array(text)
    .min(1)
    .transform(list => list.slice(0, 5)),
  metrics: z
    .array(
      z.object({
        name: text,
        target: z.union([text, z.number().transform(String)]),
      })
    )
    .min(1)
    .transform(list => list.slice(0, 3)),
  estimatedTimePerWeek: text,
});

/** The AI did not produce a usable plan. Callers must not save or show one. */
export class PlanGenerationError extends Error {
  constructor() {
    super('Could not generate your plan right now. Please try again.');
    this.name = 'PlanGenerationError';
  }
}

// ============================================================================
// AI PLAN GENERATION
// ============================================================================

export async function generatePlanWithAI(answers: GoalsAnswers): Promise<MarketingPlan> {
  try {
    const ai = getAIProvider();

    const prompt = `You are a senior digital marketing strategist creating a personalised 90-day social media marketing plan for an Australian business.

CLIENT PROFILE:
- Business type: ${BUSINESS_TYPE_LABELS[answers.businessType]}
- Primary goal: ${GOAL_LABELS[answers.primaryGoal]}
- Target audience: ${AUDIENCE_LABELS[answers.targetAudience]}
- Content volume: ${VOLUME_LABELS[answers.contentVolume]}
- Monthly budget: ${BUDGET_LABELS[answers.budgetTier]}
- Biggest challenge: ${CHALLENGE_LABELS[answers.biggestChallenge]}

Create a highly personalised, actionable 90-day marketing plan tailored to this specific profile.

Return a JSON object with EXACTLY these fields:
{
  "headline": "<compelling 8-12 word plan title tailored to their goal and business type>",
  "summary": "<3 sentences: what this plan achieves, why it's right for their profile, what success looks like at 90 days>",
  "platforms": [
    {
      "name": "<platform name: LinkedIn | Instagram | Facebook | TikTok | YouTube | Pinterest | X | Reddit | Threads>",
      "priority": "<primary or secondary>",
      "reason": "<one sentence why this platform suits their specific audience and goal>",
      "contentTypes": ["<3 specific content formats suited to their profile>"],
      "frequency": "<e.g. 3x/week>"
    }
  ],
  "contentPillars": [
    {
      "name": "<pillar name>",
      "description": "<one sentence what this pillar achieves for their goal>",
      "examples": ["<3 specific content ideas for their business type>"]
    }
  ],
  "thirtyDayActions": ["<5 specific, immediately actionable tasks — use exact steps, not vague advice>"],
  "metrics": [
    { "name": "<metric name>", "target": "<realistic target for 90 days given their volume and budget>" }
  ],
  "estimatedTimePerWeek": "<realistic weekly time commitment given their content volume>"
}

Rules:
- Include 2-3 platforms (1 primary, 1-2 secondary) — match to their audience and goal
- Include exactly 3 content pillars — be specific to their business type
- Exactly 5 thirty-day actions — concrete steps, not platitudes
- Exactly 3 metrics with realistic targets
- Address their biggest challenge in at least one action item
- For bootstrap budget: focus exclusively on organic tactics
- Use Australian English spelling (colour, organise, etc.)
- Return ONLY valid JSON, no markdown fences`;

    const response = await ai.complete({
      model: ai.models.premium,
      messages: [
        {
          role: 'system',
          content:
            'You are a precise marketing strategist. Return only valid JSON. Use Australian English.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.6,
      max_tokens: 2500,
    });

    const content = response.choices[0]?.message?.content ?? '';
    const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    return planSchema.parse(JSON.parse(jsonStr));
  } catch (error) {
    // Field names only for a bad answer: the answer itself is not logged.
    logger.error('AI marketing plan generation failed', {
      error:
        error instanceof z.ZodError
          ? `unusable fields: ${error.issues.map(i => i.path.join('.')).join(', ')}`
          : error instanceof SyntaxError
            ? 'the answer was not JSON'
            : String(error),
    });
    throw new PlanGenerationError();
  }
}
