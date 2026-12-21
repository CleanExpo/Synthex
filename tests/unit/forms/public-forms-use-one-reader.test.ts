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

  it('announces every refusal and brings it on screen', () => {
    const alerts = count(source, /role="alert"/g);
    expect(alerts).toBeGreaterThan(0);
    expect(count(source, /ref=\{reveal\}/g)).toBeGreaterThanOrEqual(alerts);
  });
});

it('the support page uses the contact form, so its message is sent', () => {
  const source = read('app/support/SupportClient.tsx');
  expect(source).toContain('<ContactForm initialSubject="support" />');
  expect(source).not.toMatch(/<form\b/);
});
