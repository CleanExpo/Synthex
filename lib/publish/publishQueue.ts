/**
 * publishQueue — lib/publish/publishQueue.ts
 *
 * Orchestrator for the auto-publish queue.
 *
 * Called by the Supabase Edge Function every 15 minutes.
 *
 * Each pass first surfaces any item stranded in 'publishing' by a crashed/timed-
 * out prior worker ('failed', no retry, outcome unknown — never re-sent
 * automatically, see reclaimStalePublishingQueueItems), then:
 *
 * Flow per queue item:
 *  1. Run five safety gates (safetyChecks.ts)
 *  2. Mark item as 'publishing'
 *  3. Decrypt platform token
 *  4. Dispatch to platform adapter (instagram / facebook / linkedin)
 *  5a. Success → mark 'published', update slot in calendar JSON
 *  5b. Failure → increment attempts; if < MAX_ATTEMPTS → schedule retry;
 *                if >= MAX_ATTEMPTS → mark 'held' + create in-app notification
 *
 * Every attempt (success or failure) is logged for audit purposes.
 *
 * Retry policy: up to 12 attempts, 4-hour interval → 48-hour window total.
 *
 * @task SYN-523
 */

import type { PublishQueueItem } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { runSafetyChecks } from './safetyChecks';
import { publishToInstagram } from './platformAdapters/instagram';
import { publishToFacebook } from './platformAdapters/facebook';
import { publishToLinkedIn } from './platformAdapters/linkedin';
import { linkedInAuthorUrn } from '@/lib/social/linkedin-organization';
import { publishToTwitter } from './platformAdapters/twitter';
import { isTwitterOAuth2Connection } from '@/lib/social/twitter-oauth-credentials';
import { publishToThreads } from './platformAdapters/threads';
import { publishToYouTube } from './platformAdapters/youtube';
import { publishToTikTok } from './platformAdapters/tiktok';
import { decryptField } from '@/lib/security/field-encryption';
import { buildAttribution } from '@/components/marketing/PostAttributionFooter';
import { portfolioBrandForOrg } from '@/lib/marketing-calendar/prompt-guard';
import type { ContentCalendarData, CalendarSlot } from '@/lib/calendar/types';
import { extractCampaignAuthorityManifest } from '@/lib/marketing-agency/campaign-authority-manifest';
import { assertCampaignPublishable } from '@/lib/marketing-agency/publish-gate';
import { resolvePlatformAccessToken } from '@/lib/platform-connections/token-readiness';
import {
  claimQueueItemForPublish,
  reclaimStalePublishingQueueItems,
  PUBLISHING_STATUS,
} from './postPublishClaim';
import {
  isSocialCutSlot,
  resolveSocialCutSource,
  UNKNOWN_SOCIAL_CUT_PATTERN,
  type SocialCutPattern,
} from './socialCutSource';
import { trackPipelineCost } from '@/lib/pipelines/track-cost';

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_ATTEMPTS = 12;
const RETRY_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
// Platforms whose real publish client can post from a caption alone (no extra
// per-slot metadata such as a subreddit, board, or video). These are the only
// platforms safe to seed into the caption-driven auto-publish queue. Reddit,
// Pinterest, YouTube and TikTok all have real publish clients too, but each
// REQUIRES slot metadata the calendar model does not yet carry (subreddit/title,
// board_id, a video URL) — seeding them here would only queue posts that fail
// their own validation, so they stay out until that metadata exists.
const AUTO_PUBLISH_PLATFORMS = new Set([
  'instagram',
  'facebook',
  'linkedin',
  'twitter',
  'threads',
]);

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ProcessQueueResult {
  processed: number;
  published: number;
  failed: number;
  held: number;
  skipped: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Mark a slot as published in the ContentCalendar JSONB column */
async function markSlotPublished(
  calendarId: string,
  slotId: string
): Promise<void> {
  const calendar = await prisma.contentCalendar.findUnique({
    where: { id: calendarId },
    select: { slots: true },
  });

  if (!calendar) return;

  const data = calendar.slots as unknown as ContentCalendarData;
  const updatedSlots = data.slots.map(slot =>
    slot.id === slotId
      ? ({
          ...slot,
          status: 'published',
          publishedAt: new Date().toISOString(),
        } as CalendarSlot & { status: string; publishedAt: string })
      : slot
  );

  await prisma.contentCalendar.update({
    where: { id: calendarId },
    data: {
      slots: { ...data, slots: updatedSlots } as unknown as Parameters<
        typeof prisma.contentCalendar.update
      >[0]['data']['slots'],
      updatedAt: new Date(),
    },
  });
}

/** Create an in-app notification for all users in the org */
async function notifyOrgUsers(
  organizationId: string,
  title: string,
  message: string,
  data?: Record<string, unknown>
): Promise<void> {
  const users = await prisma.user.findMany({
    where: { organizationId },
    select: { id: true },
  });

  if (users.length === 0) return;

  await prisma.notification.createMany({
    data: users.map(u => ({
      userId: u.id,
      type: 'warning',
      title,
      message,
      data: (data ?? undefined) as never,
    })),
  });
}

/**
 * Whether a post belongs to one of Unite-Group's own portfolio businesses,
 * decided by the single owner of that rule (portfolioBrandForOrg). A failed
 * read answers true: leaving the Synthex footer off is harmless, sending a
 * business's readers to Synthex is not (SYN-1438).
 */
async function isOwnBusinessPost(
  organizationId: string | undefined
): Promise<boolean> {
  if (!organizationId) return false;
  try {
    return (await portfolioBrandForOrg(prisma, organizationId)) !== undefined;
  } catch (error) {
    logger.warn(
      'publishQueue: portfolio membership read failed; posting without the Synthex footer',
      { organizationId, error: error instanceof Error ? error.message : error }
    );
    return true;
  }
}

/** Dispatch to the correct platform adapter.
 *
 * Applies the attribution footer (SYN-779) to new outgoing posts only. The
 * caller of this function is `processPublishQueue` processing a
 * `PublishQueueItem` in `pending`/`failed-retry` state — never a
 * backfill of previously-published posts. */
export async function dispatchToPlatform(
  platform: string,
  accessToken: string,
  profileId: string,
  caption: string,
  /**
   * OAuth 1.0a access-token secret — only required by legacy Twitter/X
   * connections. Decrypted by the caller from PlatformConnection.refreshToken
   * or metadata.accessSecret. OAuth 2.0 connections must omit this.
   */
  accessTokenSecret?: string,
  /**
   * Optional per-slot media / publish context.
   *
   * - `type`/`url` (backlog #13): Instagram Reels — when `type === 'REELS'` AND
   *   `url` is present the slot is published as a Reel via the IG adapter's
   *   REELS branch; any other combination falls back to caption-only (never
   *   post placeholder content, no-mock-data rule).
   * - `video` (SYN-1075 WS4a): the rendered short's public URL, required by the
   *   YouTube / TikTok cases — a missing video URL fails the dispatch closed
   *   rather than posting an empty video.
   * - `youtube` (SYN-1075 WS4a): the grilled search package for the YouTube
   *   video snippet (title / description / tags).
   * - `refreshToken` (SYN-1075 WS4a): decrypted OAuth refresh token for the
   *   platforms whose adapter can refresh mid-publish (youtube / tiktok /
   *   twitter OAuth 2.0).
   * - `expiresAt` / `metadata`: Twitter OAuth 2.0 publish context.
   * - `connectionId`: PlatformConnection id for OAuth 2.0 refresh-lock persistence.
   * - `articleUrl` / `articleTitle` (g3): the funnel link a LinkedIn share
   *   carries as an ARTICLE card. Read from the calendar slot's `linkUrl`.
   */
  media?: {
    type?: 'REELS';
    url?: string;
    video?: { url?: string; thumbnail?: string };
    youtube?: { title?: string; description?: string; tags?: string[] };
    refreshToken?: string;
    expiresAt?: Date | null;
    metadata?: unknown;
    connectionId?: string;
    articleUrl?: string;
    articleTitle?: string;
    /** Owning organisation: decides whether the Synthex footer applies. */
    organizationId?: string;
  }
): Promise<{
  success: boolean;
  platformPostId?: string;
  error?: string;
  /** HTTP status of a failed platform response, when the adapter saw one. */
  statusCode?: number;
}> {
  const attribution = buildAttribution({
    platform,
    existingBody: caption,
    ownBusinessPost: await isOwnBusinessPost(media?.organizationId),
  });
  const finalBody = attribution.body ?? caption;

  switch (platform) {
    case 'instagram': {
      // Reels path (backlog #13): only when the slot is explicitly REELS AND a
      // public video URL is present. If REELS is requested without a mediaUrl
      // we log and fall through to the caption-only call — posting the wrong
      // surface or placeholder media is never acceptable.
      const wantsReels = media?.type === 'REELS';
      const hasMediaUrl =
        typeof media?.url === 'string' && media.url.length > 0;

      if (wantsReels && !hasMediaUrl) {
        logger.warn(
          'publishQueue: instagram slot marked REELS but has no mediaUrl — falling back to caption-only publish',
          { platform, profileId }
        );
      }

      return publishToInstagram({
        accessToken,
        igUserId: profileId,
        caption: finalBody,
        firstComment: attribution.firstComment,
        ...(wantsReels && hasMediaUrl
          ? { mediaType: 'REELS' as const, mediaUrl: media.url }
          : {}),
      });
    }

    case 'facebook':
      return publishToFacebook({
        accessToken,
        pageId: profileId,
        message: finalBody,
      });

    case 'linkedin': {
      // SYN-1144: the author URN has one owner. A company page is stored as
      // its urn:li:organization URN; a bare id posts as the member.
      const authorUrn = linkedInAuthorUrn(profileId);
      if (!authorUrn) {
        return {
          success: false,
          error:
            'LinkedIn connection has no profile id; reconnect LinkedIn or set the organisation id',
        };
      }
      return publishToLinkedIn({
        accessToken,
        authorUrn,
        text: finalBody,
        ...(media?.articleUrl
          ? {
              articleUrl: media.articleUrl,
              ...(media.articleTitle
                ? { articleTitle: media.articleTitle }
                : {}),
            }
          : {}),
      });
    }

    case 'twitter':
      return publishToTwitter({
        accessToken,
        accessTokenSecret,
        refreshToken: media?.refreshToken,
        expiresAt: media?.expiresAt,
        metadata: media?.metadata,
        connectionId: media?.connectionId,
        text: finalBody,
      });

    case 'threads':
      return publishToThreads({
        accessToken,
        text: finalBody,
      });

    // ── nexus-viral video cuts (SYN-1075 WS4a) ─────────────────────────────
    // Reached ONLY when draining a publish_queue row a human released to
    // `pending` via POST /api/publish-queue/release. youtube/tiktok are NOT in
    // AUTO_PUBLISH_PLATFORMS, so no automated path can queue them (§15.9
    // invariant). Both require a rendered video URL.
    case 'youtube': {
      const videoUrl = media?.video?.url;
      if (!videoUrl) {
        return {
          success: false,
          error:
            'YouTube publish requires a rendered video URL on the slot — none present.',
        };
      }
      const yt = media?.youtube;
      return publishToYouTube({
        accessToken,
        refreshToken: media?.refreshToken,
        connectionId: media?.connectionId,
        videoUrl,
        // Prefer the grilled search-package title; fall back to the caption.
        title: yt?.title ?? caption,
        description: yt?.description,
        tags: yt?.tags,
      });
    }

    case 'tiktok': {
      const videoUrl = media?.video?.url;
      if (!videoUrl) {
        return {
          success: false,
          error:
            'TikTok publish requires a rendered video URL on the slot — none present.',
        };
      }
      return publishToTikTok({
        accessToken,
        refreshToken: media?.refreshToken,
        connectionId: media?.connectionId,
        videoUrl,
        caption: finalBody,
      });
    }

    default:
      return {
        success: false,
        error: `Platform '${platform}' is not yet supported by the auto-publish adapter`,
      };
  }
}

/**
 * Everything between the queue claim and the platform dispatch: the post-claim
 * kill-switch re-check, the platform connection and token, and the caption +
 * media. Returns null when the item was resolved here (held or failed, with its
 * own write); otherwise what the dispatch needs. Makes no platform call, so a
 * throw from here is a known PRE-dispatch failure (see processPublishQueue).
 */
async function prepareClaimedItem(
  item: PublishQueueItem,
  result: ProcessQueueResult
) {
  // Re-assert the org kill-switch AFTER the atomic claim (SYN-551 /
  // State-1): a concurrent worker may have recorded a 401 and paused the
  // organisation between our Gate-2 check and this claim. Any pause set
  // before the claim must win over the dispatch. (A pause set after this
  // read can still race one in-flight item — closing that fully needs a
  // cross-table conditional write Prisma cannot express; the window is a
  // single dispatch, and the item's own claim prevents double-posting.)
  const orgNow = await prisma.organization.findUnique({
    where: { id: item.organizationId },
    select: { autoPublishPaused: true },
  });
  if (orgNow?.autoPublishPaused) {
    await prisma.publishQueueItem.update({
      where: { id: item.id },
      data: {
        status: 'held',
        lastError:
          'Auto-publish paused for this organisation (kill-switch / expired social connection)',
      },
    });
    result.held++;
    return null;
  }

  // ── Get platform connection + decrypt token ────────────────────────────
  const connection = await prisma.platformConnection.findFirst({
    where: {
      organizationId: item.organizationId,
      platform: item.platform,
      isActive: true,
      deletedAt: null,
    },
    select: {
      id: true,
      accessToken: true,
      refreshToken: true,
      encryptionKeyVersion: true,
      profileId: true,
      expiresAt: true,
      metadata: true,
    },
  });

  if (!connection) {
    await prisma.publishQueueItem.update({
      where: { id: item.id },
      data: {
        status: 'failed',
        lastError: 'Platform connection disappeared after safety check',
        attempts: { increment: 1 },
        nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS),
      },
    });
    result.failed++;
    return null;
  }

  const tokenReadiness = resolvePlatformAccessToken(connection.accessToken);
  if (!tokenReadiness.ok || !tokenReadiness.accessToken) {
    logger.error('publishQueue: token decryption failed', {
      itemId: item.id,
      error: tokenReadiness.reason,
    });
    await prisma.publishQueueItem.update({
      where: { id: item.id },
      data: {
        status: 'failed',
        lastError: tokenReadiness.reason ?? 'Token could not be resolved',
        attempts: { increment: 1 },
        nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS),
      },
    });
    result.failed++;
    return null;
  }

  // ── Get caption + media for this item ──────────────────────────────────
  // Two sources, one dispatch shape:
  //  • A nexus-viral social cut (slotId `social-cut:<assetId>`) has no
  //    CalendarSlot — `deriveSocialCut` stored the caption + rendered video (+
  //    optional YouTube snippet) on the `videoAsset`. Source them from there
  //    (SYN-1094 item 3). Reached ONLY after a human release moved the row to
  //    `pending`; this branch never transitions the row (§15.9 untouched).
  //  • Every other row reads the slot from the ContentCalendar JSON as before.
  let caption = '';
  let publishMedia: {
    type?: 'REELS';
    url?: string;
    video?: { url?: string; thumbnail?: string };
    youtube?: { title?: string; description?: string; tags?: string[] };
    articleUrl?: string;
  } = {};
  // Calendar slots carry no pattern; only a social cut records one.
  let pattern: SocialCutPattern = { ...UNKNOWN_SOCIAL_CUT_PATTERN };

  if (isSocialCutSlot(item.slotId)) {
    const source = await resolveSocialCutSource(
      item.slotId,
      item.organizationId
    );
    if (!source || !source.video?.url) {
      await prisma.publishQueueItem.update({
        where: { id: item.id },
        data: {
          status: 'held',
          lastError:
            'Social cut media could not be resolved — no rendered video for this cut',
        },
      });
      result.held++;
      return null;
    }
    caption = source.caption;
    publishMedia = { video: source.video, youtube: source.youtube };
    pattern = source.pattern ?? pattern;
  } else {
    const calendar = await prisma.contentCalendar.findUnique({
      where: { id: item.calendarId },
      select: { slots: true },
    });

    const calData = calendar?.slots as unknown as ContentCalendarData | null;
    const slot = calData?.slots?.find(
      (s: CalendarSlot & { selectedCaption?: number }) => s.id === item.slotId
    ) as (CalendarSlot & { selectedCaption?: number }) | undefined;

    const captionIdx = slot?.selectedCaption ?? 0;
    caption = slot?.captions?.[captionIdx] ?? slot?.captions?.[0] ?? '';
    publishMedia = {
      type: slot?.mediaType,
      url: slot?.mediaUrl,
      video: slot?.video,
      youtube: slot?.youtube,
      articleUrl: slot?.linkUrl,
    };
  }

  if (!caption) {
    await prisma.publishQueueItem.update({
      where: { id: item.id },
      data: {
        status: 'held',
        lastError: 'No caption available for this slot',
      },
    });
    result.held++;
    return null;
  }

  return {
    connection,
    accessToken: tokenReadiness.accessToken,
    caption,
    publishMedia,
    pattern,
  };
}

/**
 * A claimed item whose pre-dispatch work threw: no platform call was made, so
 * it takes the ordinary retry. Conditional on the claim we hold. If this write
 * fails too (database down), the row stays 'publishing' and the stale-claim
 * reclaim files it as outcome-unknown — the safe direction (never re-sent),
 * at the cost of a manual check.
 */
async function retryAfterPreDispatchFailure(
  itemId: string,
  error: unknown
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  logger.error('publishQueue: pre-dispatch failure — retry scheduled', {
    itemId,
    error: message,
  });
  try {
    await prisma.publishQueueItem.updateMany({
      where: { id: itemId, status: PUBLISHING_STATUS },
      data: {
        status: 'failed',
        lastError: `Failed before dispatch (no platform call made): ${message}`,
        attempts: { increment: 1 },
        nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS),
      },
    });
  } catch (writeError) {
    logger.error('publishQueue: could not schedule pre-dispatch retry', {
      itemId,
      error:
        writeError instanceof Error ? writeError.message : String(writeError),
    });
  }
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Process all pending PublishQueueItems that are due for publish.
 * Designed to be called every 15 minutes by the Supabase Edge Function.
 */
export async function processPublishQueue(): Promise<ProcessQueueResult> {
  const result: ProcessQueueResult = {
    processed: 0,
    published: 0,
    failed: 0,
    held: 0,
    skipped: 0,
  };

  const now = new Date();

  // Crash recovery: surface any item stranded in 'publishing' by a worker that
  // died/timed out before resolving it. Its platform call may already have
  // succeeded, so it is NOT re-dispatched (at-most-once): reclaim moves it to
  // 'failed' with nextRetryAt=null and an "outcome unknown, check the platform"
  // error, which the due-fetch below and the claim both skip.
  await reclaimStalePublishingQueueItems(now);

  // Fetch items that are due: pending or failed-with-retry-ready. The
  // publishedAt: null predicate is State-6 defence-in-depth (SYN-540): a row
  // that ever recorded a confirmed platform success must never be re-selected,
  // whatever its status ended up as.
  const dueItems = await prisma.publishQueueItem.findMany({
    where: {
      OR: [
        { status: 'pending', scheduledAt: { lte: now }, publishedAt: null },
        { status: 'failed', nextRetryAt: { lte: now }, publishedAt: null },
      ],
    },
    orderBy: { scheduledAt: 'asc' },
    take: 50, // Process at most 50 items per run to stay within Edge Function limits
  });

  logger.info('publishQueue: processing', { count: dueItems.length });

  for (const item of dueItems) {
    result.processed++;

    // ── Safety gates ────────────────────────────────────────────────────────
    const safety = await runSafetyChecks({
      organizationId: item.organizationId,
      calendarId: item.calendarId,
      slotId: item.slotId,
      platform: item.platform,
    });

    if (!safety.pass) {
      logger.warn('publishQueue: safety check failed', {
        itemId: item.id,
        gate: safety.failedGate,
        reason: safety.reason,
      });

      // Shadow mode + slot_not_approved → hold indefinitely (not a retry)
      if (
        safety.failedGate === 'shadow_mode' ||
        safety.failedGate === 'auto_publish_paused' ||
        safety.failedGate === 'slot_not_approved' ||
        safety.failedGate === 'subscription_inactive' ||
        safety.failedGate === 'campaign_authority_blocked'
      ) {
        await prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'held',
            lastError: safety.reason ?? 'Safety check failed',
          },
        });
        result.held++;
      } else {
        // Token invalid or insufficient digests → treat as transient failure
        await prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'failed',
            lastError: safety.reason ?? 'Safety check failed',
            attempts: { increment: 1 },
            nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS),
          },
        });
        result.failed++;
      }
      continue;
    }

    // ── Atomically claim → 'publishing' ────────────────────────────────────
    // Conditional updateMany (status still 'pending'/'failed'-and-due) — exactly one
    // concurrent worker wins and proceeds; any overlapping pass / retry / second
    // instance loses the race here and skips WITHOUT publishing. Replaces the
    // old unconditional update, which gave no mutual exclusion and let two
    // workers both dispatch the same post to the platform. See
    // lib/publish/postPublishClaim.ts → claimQueueItemForPublish.
    const claimed = await claimQueueItemForPublish(item.id);
    if (!claimed) {
      logger.warn('publishQueue: skipping item — claimed by another worker', {
        itemId: item.id,
      });
      result.skipped++;
      continue;
    }

    // A throw between the claim and the dispatch (a transient database error)
    // happened before any platform call, so the item takes the ordinary retry
    // instead of being left in 'publishing', where the stale-claim reclaim
    // would file it as outcome-unknown with no retry. The try ENDS before
    // dispatchToPlatform on purpose: a throw from the dispatch or after it is
    // a genuinely unknown outcome and stays with the reclaim's no-retry rule.
    let prepared: Awaited<ReturnType<typeof prepareClaimedItem>>;
    try {
      prepared = await prepareClaimedItem(item, result);
    } catch (error) {
      await retryAfterPreDispatchFailure(item.id, error);
      result.failed++;
      continue;
    }
    if (!prepared) continue;
    const { connection, accessToken, caption, publishMedia, pattern } =
      prepared;

    // ── Dispatch to platform ───────────────────────────────────────────────
    const decryptedRefreshToken = connection.refreshToken
      ? (decryptField(connection.refreshToken) ?? undefined)
      : undefined;

    const twitterOAuth2 =
      item.platform === 'twitter' &&
      isTwitterOAuth2Connection(connection.metadata, connection.expiresAt);

    // Legacy Twitter/X OAuth 1.0a: access-token secret lives in refreshToken
    // (or metadata.accessSecret). OAuth 2.0 connections must NOT pass it as
    // accessTokenSecret — that column holds a genuine refresh_token instead.
    const accessTokenSecret =
      item.platform === 'twitter' && !twitterOAuth2 && decryptedRefreshToken
        ? decryptedRefreshToken
        : undefined;

    // OAuth refresh token for expiring connections (YouTube/TikTok/Twitter 2.0).
    const oauthRefreshToken =
      (item.platform === 'youtube' ||
        item.platform === 'tiktok' ||
        twitterOAuth2) &&
      decryptedRefreshToken
        ? decryptedRefreshToken
        : undefined;

    // Per-item media. For a calendar slot this is backlog #13 (Instagram Reels:
    // `mediaType: 'REELS'` + `mediaUrl` reaches the IG adapter's REELS branch)
    // plus the SYN-1075 WS4a video/youtube fields. For a social cut it is the
    // rendered video + optional YouTube snippet resolved from the videoAsset
    // (SYN-1094 item 3). dispatchToPlatform ignores fields a platform doesn't
    // use and falls back to caption-only when a URL is missing.
    const publishResult = await dispatchToPlatform(
      item.platform,
      accessToken,
      connection.profileId ?? '',
      caption,
      accessTokenSecret,
      {
        ...publishMedia,
        organizationId: item.organizationId,
        refreshToken: oauthRefreshToken,
        // Any platform that can refresh mid-publish needs the connection id
        // so BasePlatformService can use the advisory lock and persist the
        // rotated token (AT-031 residual for youtube/tiktok).
        ...(oauthRefreshToken || item.platform === 'twitter'
          ? {
              expiresAt: connection.expiresAt,
              metadata: connection.metadata,
              connectionId: connection.id,
            }
          : {}),
      }
    );

    if (publishResult.success) {
      // ── Success ──────────────────────────────────────────────────────────
      await Promise.all([
        prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'published',
            publishedAt: new Date(),
            attempts: { increment: 1 },
            lastError: null,
          },
        }),
        markSlotPublished(item.calendarId, item.slotId),
      ]);

      // PlatformPost for analytics-sync, with lineage (seam audit 06 §B5) so a
      // metric traces back to the queue row and, for a social cut, the cut
      // asset. Non-fatal: the platform already confirmed the publish, and a
      // duplicate (connectionId, platformId) must not turn that into a failure.
      if (publishResult.platformPostId) {
        const videoOrImageUrl = publishMedia.video?.url ?? publishMedia.url;
        try {
          await prisma.platformPost.create({
            data: {
              connectionId: connection.id,
              platformId: publishResult.platformPostId,
              content: caption,
              mediaUrls: videoOrImageUrl ? [videoOrImageUrl] : [],
              hashtags: [],
              mentions: [],
              status: 'published',
              publishedAt: new Date(),
              metadata: {
                postId: null,
                studioDraftId: null,
                // Literal prefix (not SOCIAL_CUT_SLOT_PREFIX) so a partial
                // jest.mock of socialCutSource cannot turn it into undefined.
                cutAssetId: isSocialCutSlot(item.slotId)
                  ? item.slotId.slice('social-cut:'.length)
                  : null,
                publishQueueItemId: item.id,
                pattern,
              },
            },
          });
        } catch (platformPostError) {
          logger.error('publishQueue: PlatformPost record not written', {
            itemId: item.id,
            platformPostId: publishResult.platformPostId,
            error:
              platformPostError instanceof Error
                ? platformPostError.message
                : String(platformPostError),
          });
        }
      }

      logger.info('publishQueue: published', {
        itemId: item.id,
        platform: item.platform,
        platformPostId: publishResult.platformPostId,
      });
      result.published++;
    } else {
      // ── Failure — hold (auth), retry, or hold (exhausted) ─────────────────
      const newAttempts = item.attempts + 1;
      // Failure State 1 (docs/AUTO-PUBLISH-FAILURE-MODES.md, SYN-538/SYN-540):
      // keyed strictly on the platform's HTTP 401 — a structured field set by
      // the adapter from its own response object, never parsed from error
      // text (which can echo user-controlled captions/URLs).
      const authExpired = publishResult.statusCode === 401;

      if (authExpired) {
        // Expired social credentials never self-heal: hold this item with no
        // retry and set the org's persistent auto-publish pause (the SYN-551
        // kill-switch, enforced by safety Gate 2) so every current AND future
        // queue row for this organisation is held until a human reconnects.
        await prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'held',
            lastError:
              publishResult.error ?? 'Platform returned 401 (unauthorized)',
            attempts: newAttempts,
            nextRetryAt: null,
          },
        });

        await prisma.organization.update({
          where: { id: item.organizationId },
          data: { autoPublishPaused: true },
        });

        // Notification + cost-ledger are independent audit/UX side effects:
        // each is isolated so neither's failure aborts the queue run NOR
        // skips the other.
        try {
          await notifyOrgUsers(
            item.organizationId,
            'Your social connection has expired',
            `Your ${item.platform} connection has expired — reconnect to resume auto-scheduling.`,
            {
              publishQueueItemId: item.id,
              platform: item.platform,
              error: publishResult.error,
            }
          );
        } catch (notifyErr) {
          logger.error('publishQueue: state-1 notification failed', {
            itemId: item.id,
            error:
              notifyErr instanceof Error
                ? notifyErr.message
                : String(notifyErr),
          });
        }
        try {
          await trackPipelineCost({
            pipeline_name: 'auto-publish',
            client_id: item.organizationId,
            run_id: item.id,
            model: 'none',
            input_tokens: 0,
            output_tokens: 0,
            cost_usd: 0,
            error_code: 'UNAUTHORIZED',
          });
        } catch (ledgerErr) {
          logger.error('publishQueue: state-1 ledger write failed', {
            itemId: item.id,
            error:
              ledgerErr instanceof Error
                ? ledgerErr.message
                : String(ledgerErr),
          });
        }

        logger.warn('publishQueue: held after unauthorized platform response', {
          itemId: item.id,
          platform: item.platform,
          error_code: 'UNAUTHORIZED',
          orgPaused: true,
          error: publishResult.error,
        });
        result.held++;
      } else if (newAttempts >= MAX_ATTEMPTS) {
        // Exhausted retries → hold + notify
        await prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'held',
            lastError:
              publishResult.error ?? 'Publish failed after max retries',
            attempts: newAttempts,
            nextRetryAt: null,
          },
        });

        await notifyOrgUsers(
          item.organizationId,
          'Post could not be published',
          `A ${item.platform} post scheduled for ${item.scheduledAt.toLocaleDateString('en-AU')} could not be published after ${MAX_ATTEMPTS} attempts and has been held for review.`,
          {
            publishQueueItemId: item.id,
            platform: item.platform,
            error: publishResult.error,
          }
        );

        logger.warn('publishQueue: held after max retries', {
          itemId: item.id,
          attempts: newAttempts,
          error: publishResult.error,
        });
        result.held++;
      } else {
        // Schedule retry in 4 hours
        await prisma.publishQueueItem.update({
          where: { id: item.id },
          data: {
            status: 'failed',
            lastError: publishResult.error ?? 'Publish failed',
            attempts: newAttempts,
            nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS),
          },
        });

        logger.warn('publishQueue: retry scheduled', {
          itemId: item.id,
          attempts: newAttempts,
          nextRetry: new Date(Date.now() + RETRY_INTERVAL_MS).toISOString(),
          error: publishResult.error,
        });
        result.failed++;
      }
    }
  }

  logger.info('publishQueue: run complete', { ...result });
  return result;
}

// ── Queue seeding ─────────────────────────────────────────────────────────────

/**
 * Seed the publish queue for all approved slots in a live-mode calendar.
 * Called when a calendar is approved or when an org switches to Live mode.
 *
 * Idempotent: skips slots that already have a queue entry.
 */
export async function seedPublishQueue(
  calendarId: string,
  organizationId: string
): Promise<number> {
  const calendar = await prisma.contentCalendar.findFirst({
    where: { id: calendarId, organizationId },
    select: { slots: true },
  });

  if (!calendar) return 0;

  const data = calendar.slots as unknown as ContentCalendarData;
  const approvedSlots = (
    data.slots as (CalendarSlot & { status?: string })[]
  ).filter(s => s.status === 'approved');

  let seeded = 0;

  for (const slot of approvedSlots) {
    if (!AUTO_PUBLISH_PLATFORMS.has(slot.platform)) {
      logger.warn(
        'publishQueue: approved slot skipped by platform adapter gate',
        {
          calendarId,
          slotId: slot.id,
          platform: slot.platform,
        }
      );
      continue;
    }

    const authorityManifest = extractCampaignAuthorityManifest(slot, data);
    const publishGate = assertCampaignPublishable({
      manifest: authorityManifest,
      platforms: [slot.platform],
      requestedAction: 'seed_publish_queue',
    });

    if (!publishGate.allowed) {
      logger.warn('publishQueue: approved slot skipped by authority gate', {
        calendarId,
        slotId: slot.id,
        platform: slot.platform,
        blockers: publishGate.blockers,
      });
      continue;
    }

    // Check if a queue item already exists for this slot
    const existing = await prisma.publishQueueItem.findFirst({
      where: {
        calendarId,
        slotId: slot.id,
        status: { notIn: ['held'] }, // Re-seed held items on explicit action
      },
    });

    if (existing) continue;

    await prisma.publishQueueItem.create({
      data: {
        organizationId,
        calendarId,
        slotId: slot.id,
        platform: slot.platform,
        scheduledAt: new Date(slot.scheduledAt),
        status: 'pending',
      },
    });
    seeded++;
  }

  logger.info('publishQueue: seeded', { calendarId, seeded });
  return seeded;
}
