/**
 * Class guard (UNI-4196): a public form never judges a reply itself. The one
 * reader is lib/forms/form-reply.ts.
 */
import { readFileSync } from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '../../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const count = (source: string, pattern: RegExp) =>
  (source.match(pattern) ?? []).length;

const PUBLIC_FORMS = [
  'app/contact/ContactForm.tsx',
  'app/(marketing)/waitlist/page.tsx',
  'app/testimonial/[token]/TestimonialForm.tsx',
  'components/opportunity-map/OpportunityMapExperience.tsx',
  'components/intentscape/IntentScapeProductTour.tsx',
  'components/intentscape/MarketingExtenderHandoff.tsx',
  'components/demo/CaptionDemo.tsx',
];

describe.each(PUBLIC_FORMS)('%s', file => {
  const source = read(file);

  it('sends every request through sendForm', () => {
    const requests = count(source, /\bfetch\(/g);
    expect(requests).toBeGreaterThan(0);
    expect(count(source, /\bsendForm\(/g)).toBe(requests);
  });

  it('does not judge or show a reply by itself', () => {
    expect(source).not.toMatch(/\b(res|response|r)\.ok\b/);
    expect(source).not.toMatch(/\.json\(\)|\.error\b/);
  });

  it('brings every refusal on screen', () => {
    const alerts = source.match(/<\w+[^<>]*role="alert"[^<>]*>/g) ?? [];
    expect(alerts.length).toBeGreaterThan(0);
    for (const alert of alerts) expect(alert).toContain('ref={reveal}');
  });

  it('uses the one form element, which locks while a request is open', () => {
    expect(source).not.toMatch(/<form\b/);
    const forms = count(source, /<PublicForm\b/g);
    expect(forms).toBeGreaterThan(0);
    expect(count(source, /\bbusy=\{/g)).toBeGreaterThanOrEqual(forms);
  });
});

it('the support page uses the contact form, so its message is sent', () => {
  const source = read('app/support/SupportClient.tsx');
  expect(source).toContain('<ContactForm initialSubject="support" />');
  expect(source).not.toMatch(/<form\b/);
});

/** The routes own the rule; a form that only checks "required" lets spaces through. */
it.each([
  ['app/api/contact/route.ts', ['name', 'message']],
  ['app/api/demo/caption/route.ts', ['businessName']],
  ['app/api/public/testimonials/[token]/route.ts', ['name', 'text']],
  ['app/api/opportunity-map/handoff/route.ts', ['name']],
  ['app/api/intentscape/public/expand/route.ts', ['originSignal']],
])('%s refuses text made only of spaces', (file, fields) => {
  const source = read(file);
  for (const field of fields) {
    expect(source).toMatch(
      new RegExp(`\\b${field}: z\\.string\\(\\)\\.trim\\(\\)\\.min\\(`)
    );
  }
});
