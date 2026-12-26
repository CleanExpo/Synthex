/**
 * Messages for a failed social-account connection (SYN-1486).
 *
 * The OAuth callback (app/api/auth/callback/[platform]/route.ts,
 * integrationErrorResponse) sends the user back to the page they started on
 * with `?error=<text>`. This file is the single owner of what each of those
 * values means in plain English. The text from the address is only ever used
 * as a lookup key; it is never shown.
 */

export interface OAuthReturnMessage {
  /** What happened, in plain English. */
  readonly message: string;
  /** What to do next. */
  readonly retry: string;
}

const RETRY_AGAIN = 'Select Connect on the platform and try again.';

/** Used for any value this map does not know. */
export const GENERIC_OAUTH_RETURN_MESSAGE: OAuthReturnMessage = {
  message: 'The account could not be connected.',
  retry: `${RETRY_AGAIN} If it keeps failing, ask your administrator.`,
};

/**
 * Exact values the callback route sends today (the first six) and the code
 * added by PR #1151.
 */
const KNOWN: Readonly<Record<string, OAuthReturnMessage>> = {
  // route.ts: expired or already used PKCE state
  'Authentication session expired. Please try connecting again.': {
    message: 'The connection attempt took too long and has expired.',
    retry: RETRY_AGAIN,
  },
  // route.ts: platform has no OAuth config in Synthex
  'Platform not configured. Please contact your administrator.': {
    message: 'This platform has not been set up in Synthex yet.',
    retry: 'Ask your administrator to add its credentials, then try again.',
  },
  // route.ts: saving the connection failed
  'Failed to store platform connection. Please try again.': {
    message:
      'The platform approved the connection but Synthex could not save it.',
    retry: RETRY_AGAIN,
  },
  // route.ts: unexpected exception in the callback
  'Authentication failed. Please try again.': {
    message: 'Something went wrong while connecting the account.',
    retry: RETRY_AGAIN,
  },
  // route.ts: provider sent error without an error_description
  'Authentication failed': {
    message: 'The platform did not approve the connection.',
    retry: RETRY_AGAIN,
  },
  // PR #1151: callback session does not match the session that started it
  oauth_session_mismatch: {
    message:
      'The connection could not be completed because your sign-in changed while you were connecting.',
    retry: `Make sure you are signed in to Synthex in this browser, then ${RETRY_AGAIN.charAt(0).toLowerCase()}${RETRY_AGAIN.slice(1)}`,
  },
};

const UNSUPPORTED_PLATFORM: OAuthReturnMessage = {
  message: 'Synthex does not support connecting that platform.',
  retry: 'Choose one of the platforms listed on this page.',
};

/** Own-property lookup so values like "constructor" cannot reach Object.prototype. */
function lookup(code: string): OAuthReturnMessage | undefined {
  return Object.prototype.hasOwnProperty.call(KNOWN, code)
    ? KNOWN[code]
    : undefined;
}

/**
 * Turn the `error` value from the address into a fixed message.
 * Returns null when there is no error to show.
 */
export function resolveOAuthReturnError(
  raw: string | null | undefined
): OAuthReturnMessage | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const known = lookup(raw);
  if (known) return known;
  // route.ts sends `Unsupported platform: <name>`; the name is not echoed.
  if (raw.startsWith('Unsupported platform:')) return UNSUPPORTED_PLATFORM;
  // Anything else, including text from the provider's error_description.
  return GENERIC_OAUTH_RETURN_MESSAGE;
}
