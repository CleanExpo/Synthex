import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Resend } from 'resend';
import { writeDefault } from '@/lib/rate-limit';

const ContactSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().email(),
  subject: z.string().max(200).optional(),
  message: z.string().trim().min(1).max(5000),
});

const CONTACT_EMAIL = 'phill.m@carsi.com.au';
const FROM = process.env.EMAIL_FROM ?? 'Synthex <noreply@synthex.social>';

/** Escape user input before interpolating into the notification email HTML. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let _resend: Resend | null = null;
function getResend(): Resend {
  if (!_resend) _resend = new Resend(process.env.RESEND_API_KEY);
  return _resend;
}

export async function POST(req: NextRequest) {
  return writeDefault(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const parsed = ContactSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { name, email, subject, message } = parsed.data;
    const subjectLabel = subject ?? 'General Inquiry';

    // Escape every user-supplied value before it enters the email HTML.
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safeSubject = escapeHtml(subjectLabel);
    const safeMessage = escapeHtml(message).replace(/\n/g, '<br />');

    const { data, error } = await getResend().emails.send({
      from: FROM,
      to: CONTACT_EMAIL,
      replyTo: email,
      subject: `[Synthex Contact] ${subjectLabel} — from ${name}`,
      html: `
        <p><strong>From:</strong> ${safeName} (${safeEmail})</p>
        <p><strong>Subject:</strong> ${safeSubject}</p>
        <hr />
        <p>${safeMessage}</p>
      `,
    });

    // Only the provider's own message id proves that it took the message.
    if (error || !data?.id?.trim()) {
      console.error('[contact] Resend error:', error ?? 'no message id');
      return NextResponse.json(
        { error: 'Failed to send message. Please try again.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  });
}
