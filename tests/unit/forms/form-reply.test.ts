import { TOO_MANY, UNCONFIRMED, sendForm } from '@/lib/forms/form-reply';

const reply = (status: number, body: string) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => JSON.parse(body),
  }) as unknown as Response;

const rules = {
  receipt: (body: Record<string, unknown>) => body.success === true,
  refusals: { 400: 'Please check your email.' },
};
const send = (status: number, body: string) =>
  sendForm(async () => reply(status, body), rules);

describe('sendForm', () => {
  it('accepts the receipt the route sends', async () => {
    expect(await send(200, '{"success":true}')).toEqual({
      received: true,
      body: { success: true },
    });
  });

  it.each([
    ['an HTML page with status 200', 200, '<h1>Hello</h1>'],
    ['an empty 201', 201, ''],
    ['an empty object', 200, '{}'],
    ['null', 200, 'null'],
    ['a refusal sent with status 200', 200, '{"success":false}'],
    ['a receipt sent with status 500', 500, '{"success":true}'],
  ])('does not accept %s', async (_name, status, body) => {
    expect(await send(status, body)).toEqual({
      received: false,
      message: UNCONFIRMED,
    });
  });

  it('explains a listed refusal and never shows server text', async () => {
    expect(await send(400, '{"error":"ZodError at path"}')).toEqual({
      received: false,
      message: 'Please check your email.',
    });
    expect(await send(503, '{"error":"db.internal refused"}')).toEqual({
      received: false,
      message: UNCONFIRMED,
    });
  });

  it('tells the person to wait when there were too many requests', async () => {
    expect(await send(429, '')).toEqual({ received: false, message: TOO_MANY });
  });

  it('turns a dropped connection into an answer', async () => {
    const dropped = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await sendForm(dropped, rules)).toEqual({
      received: false,
      message: UNCONFIRMED,
    });
  });
});
