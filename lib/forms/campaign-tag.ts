/** The longest campaign tag the lead and map routes accept. */
const LONGEST = 100;

/**
 * A utm tag from the page's link, cut to the length the routes accept: a person
 * cannot see or correct it, so it must never be the reason a form is refused.
 */
export function campaignTag(
  name: 'utm_source' | 'utm_medium' | 'utm_campaign'
): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const tag = new URLSearchParams(window.location.search).get(name)?.trim();
  return tag?.slice(0, LONGEST) || undefined;
}
