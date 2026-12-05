/**
 * LinkedIn organisation resolution for OAuth connections.
 *
 * A company-page connection stores its profileId as the full organisation URN
 * (`urn:li:organization:{id}`, built by linkedInOrganizationProfileId). The
 * OAuth callback and the organisation override route are the only writers.
 * A bare id is always the member's OpenID `sub` and posts as a person: the
 * author type is never guessed from the id's characters, because LinkedIn
 * gives no format guarantee for `sub` (SYN-1144 review).
 *
 * Spec: docs/specs/2026-07-09-carsi-linkedin-golive-spec.md (E1).
 *
 * FAILURE MODE: never throws — an unresolved organisation falls back to the
 * member id and the manual override endpoint (E2) is the deterministic path.
 */

import { logger } from '@/lib/logger';

export const LINKEDIN_ORGANIZATION_SOCIAL_SCOPE = 'w_organization_social';

const LINKEDIN_ORGANIZATION_ACLS_URL =
  'https://api.linkedin.com/v2/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED';

const ORGANIZATION_URN_PATTERN = /^urn:li:organization:(\d+)$/;

export interface LinkedInOrganizationResolution {
  /**
   * Numeric organisation id to store as the connection profileId — set only
   * when exactly one APPROVED ADMINISTRATOR organisation resolved.
   */
  organizationId: string | null;
  /** Every admin organisation id found (remediation / manual override input). */
  adminOrganizationIds: string[];
}

const EMPTY_RESOLUTION: LinkedInOrganizationResolution = {
  organizationId: null,
  adminOrganizationIds: [],
};

/**
 * The profileId a company-page connection stores: the explicit organisation
 * URN. Writers call this; nothing else builds an organisation profileId.
 */
export function linkedInOrganizationProfileId(organizationId: string): string {
  return `urn:li:organization:${organizationId.trim()}`;
}

/**
 * The one rule for turning a stored LinkedIn connection profileId into the
 * post author URN (SYN-1144). Every publish path calls this; none copies it.
 *
 * - a full `urn:li:` URN is used as stored (company pages are stored this way);
 * - any other id is the OpenID member id: `urn:li:person:{id}`, whatever
 *   characters it contains;
 * - an empty id returns null so the caller fails closed instead of posting
 *   under a malformed author.
 */
export function linkedInAuthorUrn(
  profileId: string | null | undefined
): string | null {
  const id = profileId?.trim();
  if (!id) return null;
  if (id.startsWith('urn:li:')) return id;
  return `urn:li:person:${id}`;
}

/** True when the granted OAuth scope allows organisation publishing. */
export function scopeGrantsOrganizationSocial(
  scope: string | null | undefined
): boolean {
  if (!scope) return false;
  return scope.split(/[\s,]+/).includes(LINKEDIN_ORGANIZATION_SOCIAL_SCOPE);
}

/**
 * Extract numeric organisation ids from an organizationAcls response.
 * Elements look like `{ organization: 'urn:li:organization:112760720', ... }`.
 */
export function extractAdminOrganizationIds(response: unknown): string[] {
  const elements = (response as { elements?: unknown[] } | null)?.elements;
  if (!Array.isArray(elements)) return [];

  const ids = new Set<string>();
  for (const element of elements) {
    const organization = (element as { organization?: unknown } | null)
      ?.organization;
    if (typeof organization !== 'string') continue;
    const match = organization.match(ORGANIZATION_URN_PATTERN);
    if (match) ids.add(match[1]);
  }
  return [...ids];
}

/**
 * Resolve the authorising member's admin'd LinkedIn organisation.
 *
 * Only runs when the granted scope includes `w_organization_social`; a
 * member-only connection keeps its member id (personal posting is rejected
 * downstream by the owned-page gate, never silently redirected).
 */
export async function resolveLinkedInOrganizationProfile(params: {
  accessToken: string;
  grantedScope: string | null | undefined;
}): Promise<LinkedInOrganizationResolution> {
  if (!scopeGrantsOrganizationSocial(params.grantedScope)) {
    return EMPTY_RESOLUTION;
  }

  try {
    const response = await fetch(LINKEDIN_ORGANIZATION_ACLS_URL, {
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'X-Restli-Protocol-Version': '2.0.0',
      },
    });

    if (!response.ok) {
      logger.warn('[linkedin] organizationAcls lookup failed', {
        status: response.status,
      });
      return EMPTY_RESOLUTION;
    }

    const adminOrganizationIds = extractAdminOrganizationIds(
      await response.json()
    );

    if (adminOrganizationIds.length === 1) {
      return { organizationId: adminOrganizationIds[0], adminOrganizationIds };
    }

    logger.warn(
      '[linkedin] could not auto-resolve a single admin organisation — set the numeric organisation id via the connection organization override endpoint',
      { adminOrganizationCount: adminOrganizationIds.length }
    );
    return { organizationId: null, adminOrganizationIds };
  } catch (error) {
    logger.warn('[linkedin] organizationAcls lookup errored', { error });
    return EMPTY_RESOLUTION;
  }
}
