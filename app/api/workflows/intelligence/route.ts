/**
 * Workflow Intelligence API
 * Phase 65: Campaign Intelligence Engine
 *
 * GET  /api/workflows/intelligence?templateId=X — performance analysis
 * POST /api/workflows/intelligence/apply — apply suggested prompt improvement
 */
import { NextRequest, NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/rate-limit/rate-limiter';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import {
  APISecurityChecker,
  DEFAULT_POLICIES,
} from '@/lib/security/api-security-checker';
import {
  extractPatterns,
  optimizePrompt,
  promptTemplateHash,
} from '@/lib/workflow/intelligence';
import { requireEntitlement } from '@/lib/billing/require-entitlement';
import { hasPlatformAIKey } from '@/lib/ai/platform-keys';

export const runtime = 'nodejs';

async function getOrgId(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { organizationId: true },
  });
  return user?.organizationId ?? null;
}

async function _handleGet(request: NextRequest) {
  const security = await APISecurityChecker.check(
    request,
    DEFAULT_POLICIES.AUTHENTICATED_READ
  );
  if (!security.allowed || !security.context.userId) {
    return NextResponse.json(
      { error: 'Authentication required' },
      { status: 401 }
    );
  }
  const userId = security.context.userId;
  // Subscription gate — Professional plan or higher (status-aware, fails closed).
  const entitlement = await requireEntitlement(userId, 'workflows');
  if (!entitlement.allowed) {
    return NextResponse.json(
      {
        error: 'This feature requires a Professional or Business plan.',
        upgrade: true,
      },
      { status: 403 }
    );
  }
  const orgId = await getOrgId(userId);
  if (!orgId)
    return NextResponse.json(
      { error: 'No organisation found' },
      { status: 403 }
    );

  const { searchParams } = new URL(request.url);
  const templateId = searchParams.get('templateId');

  if (!templateId) {
    return NextResponse.json(
      { error: 'templateId query parameter is required' },
      { status: 400 }
    );
  }

  // Extract patterns from StepExecution history
  const analysis = await extractPatterns(templateId, orgId);

  // For low-performing steps, fetch sample outputs and generate improvement suggestions
  // Only do this if there are low-performing steps and OpenRouter is configured
  if (analysis.lowPerformingCount > 0 && hasPlatformAIKey()) {
    const lowPerformingSteps = analysis.patterns.filter(p => p.isLowPerforming);

    const optimisationPromises = lowPerformingSteps
      .slice(0, 3)
      .map(async pattern => {
        // Get sample outputs for low-confidence executions at this step
        const executions = await prisma.workflowExecution.findMany({
          where: { workflowId: templateId, organizationId: orgId },
          select: { id: true },
          take: 20,
        });
        const executionIds = executions.map(e => e.id);

        const lowSteps = await prisma.stepExecution.findMany({
          where: {
            workflowExecutionId: { in: executionIds },
            stepIndex: pattern.stepIndex,
            status: 'completed',
            confidenceScore: { lt: 0.75 },
          },
          select: { outputData: true },
          take: 3,
        });

        const highSteps = await prisma.stepExecution.findMany({
          where: {
            workflowExecutionId: { in: executionIds },
            stepIndex: pattern.stepIndex,
            status: 'completed',
            confidenceScore: { gte: 0.85 },
          },
          select: { outputData: true },
          take: 3,
        });

        const extractContent = (output: unknown): string => {
          if (!output || typeof output !== 'object') return '';
          const o = output as { content?: string };
          return o.content ?? JSON.stringify(output).slice(0, 500);
        };

        const lowSamples = lowSteps.map(s => extractContent(s.outputData));
        const highSamples = highSteps.map(s => extractContent(s.outputData));

        try {
          const suggestion = await optimizePrompt(
            pattern.promptTemplate,
            lowSamples,
            highSamples
          );
          pattern.improvementSuggestion = suggestion.suggestedPrompt;
          return { stepIndex: pattern.stepIndex, suggestion };
        } catch {
          return null;
        }
      });

    await Promise.allSettled(optimisationPromises);
  }

  return NextResponse.json({ analysis });
}

const applySchema = z.object({
  templateId: z.string().cuid(),
  stepIndex: z.number().int().min(0),
  newPrompt: z.string().min(1).max(5000),
  /** `promptTemplateHash` of the prompt the improvement was written for. */
  basedOn: z.string().min(1).max(64),
});

export async function POST(request: NextRequest) {
  const security = await APISecurityChecker.check(
    request,
    DEFAULT_POLICIES.AUTHENTICATED_WRITE
  );
  if (!security.allowed || !security.context.userId) {
    return NextResponse.json(
      { error: 'Authentication required' },
      { status: 401 }
    );
  }
  const userId = security.context.userId;
  // Subscription gate — Professional plan or higher (status-aware, fails closed).
  const entitlement = await requireEntitlement(userId, 'workflows');
  if (!entitlement.allowed) {
    return NextResponse.json(
      {
        error: 'This feature requires a Professional or Business plan.',
        upgrade: true,
      },
      { status: 403 }
    );
  }
  const orgId = await getOrgId(userId);
  if (!orgId)
    return NextResponse.json(
      { error: 'No organisation found' },
      { status: 403 }
    );

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = applySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Validation failed',
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { templateId, stepIndex, newPrompt, basedOn } = parsed.data;

  const template = await prisma.workflowTemplate.findFirst({
    where: { id: templateId, organizationId: orgId },
    select: { id: true, steps: true },
  });

  if (!template) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 });
  }

  const steps = template.steps as Array<Record<string, unknown>>;

  if (stepIndex >= steps.length) {
    return NextResponse.json(
      {
        error: `Step index ${stepIndex} out of range (template has ${steps.length} steps)`,
      },
      { status: 400 }
    );
  }

  // Never replace a prompt someone has edited since the improvement was
  // written, nor another step someone is saving at this moment.
  const changed = () =>
    NextResponse.json(
      {
        error:
          'This workflow has changed since the suggestion was made. Reload to see the current version.',
      },
      { status: 409 }
    );
  const saved = steps[stepIndex].promptTemplate;
  if (promptTemplateHash(typeof saved === 'string' ? saved : '') !== basedOn) {
    return changed();
  }
  const { count } = await prisma.workflowTemplate.updateMany({
    where: {
      id: templateId,
      organizationId: orgId,
      steps: { equals: template.steps as never },
    },
    data: {
      steps: steps.map((step, i) =>
        i === stepIndex ? { ...step, promptTemplate: newPrompt } : step
      ) as never,
    },
  });
  if (count === 0) return changed();

  return NextResponse.json({
    success: true,
    templateId,
    stepIndex,
    updatedPrompt: newPrompt,
  });
}

// RA-3024 — rate-limited wrapper around the existing handler.
export async function GET(request: NextRequest) {
  return withRateLimit(request, async () => _handleGet(request));
}
