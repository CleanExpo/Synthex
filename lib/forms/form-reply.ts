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

export const TOO_MANY =
  'Too many requests from your connection. Please wait a few minutes and try again.';

type Body = Record<string, unknown>;

export interface FormReplyRules {
  /** True only for the body the route sends when the work is done. */
  receipt: (body: Body) => boolean;
  /** Refusals the person can act on, by status. */
  refusals?: Partial<Record<number, string>>;
}

export type FormReply =
  | { received: true; body: Body }
  | { received: false; message: string };

/** Sends the request and reads the answer. A dropped connection is a refusal, not an exception. */
export async function sendForm(
  send: () => Promise<Response>,
  { receipt, refusals = {} }: FormReplyRules
): Promise<FormReply> {
  let res: Response;
  try {
    res = await send();
  } catch {
    return { received: false, message: UNCONFIRMED };
  }
  if (res.status === 429) return { received: false, message: TOO_MANY };
  if (!res.ok) {
    return { received: false, message: refusals[res.status] ?? UNCONFIRMED };
  }
  const body: unknown = await res.json().catch(() => null);
  if (body && typeof body === 'object' && receipt(body as Body)) {
    return { received: true, body: body as Body };
  }
  return { received: false, message: UNCONFIRMED };
}
