/** Two copies of one waitlist request at the same moment are one place on the list (UNI-4204). */
import { createMockNextRequest } from '@/tests/helpers/mock-request';

const mockFind = jest.fn();
const mockCreate = jest.fn();
const mockMail = jest.fn();
jest.mock('@/lib/prisma', () => ({
  prisma: {
    waitlistEntry: {
      findUnique: (...a: unknown[]) => mockFind(...a),
      create: (...a: unknown[]) => mockCreate(...a),
    },
  },
}));
jest.mock('@/lib/rate-limit', () => ({
  authStrict: (_req: unknown, fn: () => unknown) => fn(),
}));
jest.mock('@/lib/email/waitlist-email', () => ({
  sendWaitlistConfirmationEmail: (...a: unknown[]) => mockMail(...a),
}));

import { POST } from '@/app/api/waitlist/route';

const join = () =>
  POST(
    createMockNextRequest({
      method: 'POST',
      url: 'http://localhost/api/waitlist',
      body: { email: 'sam@example.test' },
    })
  );

beforeEach(() => {
  mockFind.mockResolvedValue(null);
});

it('confirms the second copy and mails nothing twice', async () => {
  mockCreate.mockRejectedValue(Object.assign(new Error(), { code: 'P2002' }));
  const res = await join();
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true });
  expect(mockMail).not.toHaveBeenCalled();
});

it('still fails on any other database fault', async () => {
  mockCreate.mockRejectedValue(Object.assign(new Error(), { code: 'P1001' }));
  await expect(join()).rejects.toThrow();
});
