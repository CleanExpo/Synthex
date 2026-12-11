/**
 * Pure validator for the public credential-intake form.
 *
 * Only API keys / OAuth tokens are accepted. Anything that looks like a
 * password, a sentence or free-text "details" is rejected. Never log `value`.
 */

export const CREDENTIAL_INTAKE_SECRET_TYPES = [
  'api_key',
  'oauth_token',
  'oauth_refresh_token',
] as const;

export type CredentialIntakeSecretType =
  (typeof CREDENTIAL_INTAKE_SECRET_TYPES)[number];

export const NOT_AN_API_KEY_MESSAGE =
  'This does not look like an API key or token. Never send passwords here. For Google, Meta, LinkedIn etc. use the "Connect" (OAuth) option instead.';

const MIN_LENGTH = 20;
const MAX_LENGTH = 4096;
const MIN_DISTINCT_CHARS = 10;
const MIN_ENTROPY_BITS = 3.0;
/** Token-safe alphabet: base64/base64url, hex, JWT dots, common prefixes. */
const KEY_CHARSET = /^[A-Za-z0-9._~+/=:|-]+$/;
/** passphrase-style: word-word-word */
const PASSPHRASE = /^([A-Za-z]{3,}[-_.]){2,}[A-Za-z]{3,}\d{0,4}$/;

function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export type KeyValidation = { ok: true } | { ok: false; reason: string };

export function validateApiKeyShape(
  _type: CredentialIntakeSecretType,
  value: string
): KeyValidation {
  const fail: KeyValidation = { ok: false, reason: NOT_AN_API_KEY_MESSAGE };
  if (value !== value.trim() || /\s/.test(value)) return fail;
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) return fail;
  if (!KEY_CHARSET.test(value)) return fail;
  if (new Set(value).size < MIN_DISTINCT_CHARS) return fail;
  if (shannonEntropy(value) < MIN_ENTROPY_BITS) return fail;
  if (PASSPHRASE.test(value)) return fail;
  return { ok: true };
}

export function looksLikeApiKey(
  type: CredentialIntakeSecretType,
  value: string
): boolean {
  return validateApiKeyShape(type, value).ok;
}
