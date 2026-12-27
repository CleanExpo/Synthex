/**
 * The one reader of a reply to a public form (UNI-4194).
 *
 * Allow-list: a reply counts as received only when the caller recognises the
 * receipt the route really sends. A page of HTML with status 200, or an empty
 * 201, is not a receipt. A refusal is shown only when the caller lists it, so
 * the server's own text never reaches the page.
 */

/** Never says the message was lost: a reply can go missing after the work is done. */
export const UNCONFIRMED =
  'Something went wrong on our side, so we cannot be sure we received this. Please try again.';

/** Says how long to wait when the server does. The limit may be ours, not the person's. */
function tooMany(retryAfter: string | null | undefined): string {
  const minutes = Math.ceil(Number(retryAfter) / 60);
  const wait =
    minutes > 1 && minutes <= 24 * 60
      ? `about ${minutes} minutes`
      : minutes === 1
        ? 'a minute'
        : 'a while';
  return `Too many requests just now. Please wait ${wait} and try again.`;
}

/** Text a person can read, or an id: not empty and not only spaces. */
export const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

type Body = Record<string, unknown>;

export interface FormReplyRules {
  /** True only for the body the route sends when the work is done. */
  receipt: (body: Body) => boolean;
  /** Refusals the person can act on, by status. */
  refusals?: Partial<Record<number, string>>;
}

export type FormReply =
  | { received: true; body: Body }
  | {
      received: false;
      /** 0 when no answer came back at all. */
      status: number;
      message: string;
    };

/** Sends the request and reads the answer. A dropped connection is a refusal, not an exception. */
export async function sendForm(
  send: () => Promise<Response>,
  { receipt, refusals = {} }: FormReplyRules
): Promise<FormReply> {
  let res: Response;
  try {
    res = await send();
  } catch {
    return { received: false, status: 0, message: UNCONFIRMED };
  }
  const { status } = res;
  if (status === 429) {
    return {
      received: false,
      status,
      message: tooMany(res.headers?.get('Retry-After')),
    };
  }
  if (!res.ok) {
    return {
      received: false,
      status,
      message: refusals[status] ?? UNCONFIRMED,
    };
  }
  const body: unknown = await res.json().catch(() => null);
  if (
    body &&
    typeof body === 'object' &&
    !(body as Body).error &&
    receipt(body as Body)
  ) {
    return { received: true, body: body as Body };
  }
  return { received: false, status, message: UNCONFIRMED };
}
