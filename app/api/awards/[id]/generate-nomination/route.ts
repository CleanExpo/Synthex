/**
 * Awards API — Generate Nomination (Phase 94)
 *
 * POST /api/awards/[id]/generate-nomination
 *   — Generates an AI nomination for the given award and saves it to the record
 *
 * @module app/api/awards/[id]/generate-nomination/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { getUserIdFromRequestOrCookies } from '@/lib/auth/jwt-utils';
import { generateNomination } from '@/lib/awards/nomination-writer';

// ─── Validation ─────────────────────────────────────────────────────────────

const GenerateNominationSchema = z.object({
  brand: z.object({
    canonicalName: z.string().min(1).max(200),
    description: z.string().min(1).max(1000),
    credentials: z.array(z.string()).optional(),
    achievements: z.array(z.string()).optional(),
    location: z.string().max(200).optional(),
  }),
  byokApiKey: z.string().optional(),
});

// ─── POST /api/awards/[id]/generate-nomination ────────────────────────────────

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const userId = await getUserIdFromRequestOrCookies(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorised' }, { status: 401 });
    }

    // Verify the award belongs to the user
    const award = await prisma.awardListing.findFirst({
      where: { id, userId },
    });
    if (!award) {
      return NextResponse.json({ error: 'Award not found' }, { status: 404 });
    }

    const body = await request.json();
    const parsed = GenerateNominationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { brand, byokApiKey } = parsed.data;

    // Generate the nomination
    const draft = await generateNomination(
      {
        award: {
          name: award.name,
          category: award.category,
          organizer: award.organizer,
        },
        brand,
      },
      byokApiKey
    );

    // The template is only a stand-in for when AI is unavailable. It never
    // replaces a draft the user already has.
    // Nothing replaces a draft that changed while this one was being written:
    // the write only happens if the draft is still the one read above.
    let saved = false;
    if (draft.isAiGenerated || !award.nominationDraft?.trim()) {
      const { count } = await prisma.awardListing.updateMany({
        where: { id, userId, nominationDraft: award.nominationDraft },
        data: { nominationDraft: draft.body },
      });
      saved = count === 1;
    }

    return NextResponse.json({ draft, saved });
  } catch (err) {
    console.error('[POST /api/awards/[id]/generate-nomination]', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
