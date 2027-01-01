/**
 * Save a sentiment result on the comment it was worked out from.
 *
 * Scoring takes seconds and the caller names the comment, so two things are
 * checked at the moment of writing: the caller may comment on that content,
 * and the comment still says what was scored.
 */

import prisma from '@/lib/prisma';
import { contentAccess } from '@/lib/content/content-access';

export interface CommentSentiment {
  sentiment: string;
  score: number;
  emotions: { emotion: string; intensity: number }[];
}

/** True when the comment was updated. */
export async function saveCommentSentiment(
  userId: string,
  commentId: string,
  scoredText: string,
  result: CommentSentiment
): Promise<boolean> {
  const comment = await prisma.contentComment.findUnique({
    where: { id: commentId },
    select: { contentType: true, contentId: true },
  });
  if (!comment) return false;
  const access = await contentAccess(
    comment.contentType,
    comment.contentId,
    userId
  );
  if (access !== 'comment') return false;

  const { count } = await prisma.contentComment.updateMany({
    where: { id: commentId, content: scoredText },
    data: {
      sentiment: result.sentiment,
      sentimentScore: result.score,
      emotions: result.emotions,
    },
  });
  return count > 0;
}
