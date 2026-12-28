import { MetadataRoute } from 'next';
import prisma from '@/lib/prisma';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://synthex.social';

/**
 * XML Sitemap — generated at request time via Next.js MetadataRoute.
 * app/sitemap.xml/route.ts is neutralised to prevent route conflict.
 *
 * Static pages carry no lastModified: the request time is not when a page
 * changed, and Google stops trusting lastmod on a site that reports it wrongly.
 *
 * Priority guide:
 *   1.0 — Homepage
 *   0.9 — Primary pillar pages (high conversion, high keyword value)
 *   0.8 — Secondary pillar/compare/feature pages
 *   0.7 — Standard marketing
 *   0.6 — Blog index + individual posts
 *   0.5–0.6 — Support, contact, utility
 *   0.3 — Legal
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Fetch published blog posts for dynamic entries
  let blogEntries: MetadataRoute.Sitemap = [];
  try {
    const posts = await prisma.blogPost.findMany({
      where: { status: 'published' },
      select: { slug: true, publishedAt: true, updatedAt: true },
      orderBy: { publishedAt: 'desc' },
    });

    blogEntries = posts.map(post => ({
      url: `${BASE_URL}/blog/${post.slug}`,
      lastModified: (
        post.updatedAt ??
        post.publishedAt ??
        new Date()
      ).toISOString(),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    }));
  } catch {
    // Non-fatal — sitemap degrades gracefully if DB is unavailable
    blogEntries = [];
  }

  return [
    // ── Core ───────────────────────────────────────────────────
    {
      url: BASE_URL,
      changeFrequency: 'daily',
      priority: 1.0,
    },

    // ── Primary Pillar Pages ───────────────────────────────────
    {
      url: `${BASE_URL}/opportunity-map`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${BASE_URL}/agencies`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${BASE_URL}/features/ai-content`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${BASE_URL}/features/platforms`,
      changeFrequency: 'monthly',
      priority: 0.9,
    },

    // ── Compare / Competitor Pages ─────────────────────────────
    {
      url: `${BASE_URL}/compare`,
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/compare/hootsuite`,
      changeFrequency: 'monthly',
      priority: 0.8,
    },

    // ── Services ───────────────────────────────────────────────
    {
      url: `${BASE_URL}/add-ons/mcp-app-development`,
      changeFrequency: 'monthly',
      priority: 0.9,
    },

    // ── Standard Marketing Pages ───────────────────────────────
    {
      url: `${BASE_URL}/features`,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/pricing`,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/demo`,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/add-ons`,
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${BASE_URL}/about`,
      changeFrequency: 'monthly',
      priority: 0.7,
    },

    // ── RestoreAssist brand landing pages ──────────────────────
    // A different brand, but served from this host, so these belong in this
    // host's sitemap — both set `robots: index, follow` and canonicals under
    // this origin, and omitting indexable pages only makes them harder to
    // discover. Their Synthex-branded chrome is stripped at the route-group
    // level (see app/(landing)/layout.tsx); that is a document-identity
    // concern, separate from which URLs this host advertises.
    {
      url: `${BASE_URL}/restoreassist/pricing`,
      // Mirrors published RestoreAssist pricing, so it changes when that does.
      changeFrequency: 'monthly',
      priority: 0.8, // conversion page — same tier as /pricing
    },
    {
      url: `${BASE_URL}/restoreassist/insurers`,
      changeFrequency: 'monthly',
      priority: 0.7, // secondary-audience landing page
    },

    // ── Blog ───────────────────────────────────────────────────
    // The index is an empty page until a post is published, so it is listed
    // only alongside its posts.
    ...(blogEntries.length > 0
      ? [
          {
            url: `${BASE_URL}/blog`,
            changeFrequency: 'weekly' as const,
            priority: 0.8,
          },
          ...blogEntries,
        ]
      : []),

    // ── Trust ──────────────────────────────────────────────────
    {
      url: `${BASE_URL}/security`,
      changeFrequency: 'monthly',
      priority: 0.6,
    },

    // ── Utility ────────────────────────────────────────────────
    {
      url: `${BASE_URL}/contact`,
      changeFrequency: 'monthly',
      priority: 0.6,
    },

    // ── Legal ──────────────────────────────────────────────────
    {
      url: `${BASE_URL}/privacy`,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${BASE_URL}/terms`,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
  ];
}
