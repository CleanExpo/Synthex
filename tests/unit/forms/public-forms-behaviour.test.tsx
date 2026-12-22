/**
 * What a person sees while and after a public form is sent (UNI-4204).
 * One test for each kind of fault the release review found.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { ContactForm } from '@/app/contact/ContactForm';
import { TestimonialForm } from '@/app/testimonial/[token]/TestimonialForm';
import { generateMetadata } from '@/app/testimonial/[token]/page';
import { CaptionDemo } from '@/components/demo/CaptionDemo';
import { INTENTSCAPE_DEMO_MAP } from '@/components/intentscape/demo-data';
import { IntentScapeProductTour } from '@/components/intentscape/IntentScapeProductTour';
import { OpportunityMapExperience } from '@/components/opportunity-map/OpportunityMapExperience';

type Reply = { status?: number; body: unknown; retryAfter?: string };
const response = ({ status = 200, body, retryAfter }: Reply) =>
  ({
    status,
    ok: status < 300,
    headers: { get: () => retryAfter ?? null },
    json: async () => {
      if (typeof body === 'string') throw new SyntaxError('not JSON');
      return body;
    },
  }) as unknown as Response;

let fetchMock: jest.Mock;
const scrolled = jest.fn();
beforeEach(() => {
  scrolled.mockClear();
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  Element.prototype.scrollIntoView = scrolled;
  window.history.replaceState({}, '', '/');
});

/** Leaves the next request open until the returned function answers it. */
function hold() {
  let answer!: (reply: Reply) => void;
  fetchMock.mockReturnValueOnce(
    new Promise(resolve => {
      answer = reply => resolve(response(reply));
    })
  );
  return (reply: Reply) =>
    act(async () => {
      answer(reply);
    });
}
const next = (reply: Reply) => fetchMock.mockResolvedValueOnce(response(reply));
const type = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const press = async (name: RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const sentBody = () => JSON.parse(fetchMock.mock.lastCall![1].body);

const MAP = {
  version: '1.0',
  generatedAt: '2026-12-21T02:00:00.000Z',
  brandContext: {
    businessName: 'Corner Bakery',
    website: 'https://bakery.example',
    industry: null,
    description: null,
    audience: null,
    tone: null,
    topics: [],
    confidence: 50,
  },
  evidence: [],
  signals: [],
  gaps: [],
  opportunities: [
    {
      id: 'a',
      rank: 1,
      title: 'Answer weekday questions',
      direction: 'Write one page.',
      whyNow: 'Nobody answers them.',
      score: 70,
      value: 'high',
      effort: 'low',
      evidence: [],
      assumptions: [],
      outcome: 'More visits.',
    },
  ],
  fit: { score: 60, state: 'developing', explanation: 'Some context.' },
  recommendedNextMove: 'Write one page.',
  serviceRecommendation: {
    title: 'Start small',
    summary: 'One page first.',
    included: [],
    boundaries: [],
  },
};

async function openMap() {
  render(<OpportunityMapExperience />);
  type(
    screen.getByLabelText(/Website, social links/),
    'https://bakery.example'
  );
  next({ body: { scanId: 'scan_123456789', map: MAP } });
  await press(/build my free map/i);
}
function fillHandoff(email: string) {
  type(screen.getByLabelText('Name'), 'Sam Baker');
  type(screen.getByLabelText('Work email'), email);
  fireEvent.click(screen.getByRole('checkbox'));
}
function fillContact() {
  type(screen.getByLabelText('Name'), 'Sam');
  type(screen.getByLabelText('Email'), 'sam@example.test');
  type(screen.getByLabelText('Message'), 'original');
}
const CONFIG = { title: 'Tell us', subtitle: 'Please', businessName: 'Bakery' };
async function openTestimonial(config: Reply = { body: CONFIG }) {
  next(config);
  await act(async () => {
    render(<TestimonialForm paramsPromise={Promise.resolve({ token: 't' })} />);
  });
}
function fillTestimonial() {
  type(screen.getByPlaceholderText('Jane Smith'), 'Sam');
  type(screen.getByPlaceholderText(/Tell us about/), 'Lovely fresh bread');
  fireEvent.click(document.querySelectorAll('form button')[4]);
}
async function openHandoff() {
  render(<IntentScapeProductTour />);
  await press(/use safe starting guardrails/i);
  await press(/approve this exact direction/i);
  await press(/prepare this plan/i);
}
function fillBrief() {
  type(screen.getByLabelText(/Business or project name/), 'Bakery');
  type(screen.getByLabelText('Email'), 'sam@example.test');
  fireEvent.click(screen.getByLabelText(/Share this brief/));
}

describe('nothing can be edited while it is being sent, and it opens again after a refusal', () => {
  it('contact and support', async () => {
    render(<ContactForm initialSubject="support" />);
    fillContact();
    const answer = hold();
    await press(/send request/i);
    expect(screen.getByLabelText('Message')).toBeDisabled();
    await answer({ status: 500, body: {} });
    expect(screen.getByLabelText('Message')).toBeEnabled();
    expect(screen.getByLabelText('Message')).toHaveValue('original');
  });

  it('testimonial', async () => {
    await openTestimonial();
    fillTestimonial();
    const answer = hold();
    await press(/submit testimonial/i);
    expect(screen.getByPlaceholderText(/Tell us about/)).toBeDisabled();
    await answer({ status: 500, body: {} });
    expect(screen.getByPlaceholderText(/Tell us about/)).toBeEnabled();
  });

  it('caption demo', async () => {
    render(<CaptionDemo />);
    type(screen.getByLabelText('Business name'), 'First');
    const answer = hold();
    await press(/generate caption/i);
    expect(screen.getByLabelText('Business name')).toBeDisabled();
    await answer({ body: { caption: 'Hello', tier: 'sample' } });
    expect(screen.getByLabelText('Business name')).toBeEnabled();
  });

  it('map website, map contact details and map feedback', async () => {
    render(<OpportunityMapExperience />);
    const box = screen.getByLabelText(/Website, social links/);
    type(box, 'https://bakery.example');
    const map = hold();
    await press(/build my free map/i);
    expect(box).toBeDisabled();
    await map({ body: { scanId: 'scan_123456789', map: MAP } });

    fillHandoff('a@example.test');
    const handoff = hold();
    await press(/continue with this map/i);
    expect(screen.getByLabelText('Work email')).toBeDisabled();
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await handoff({ status: 500, body: {} });

    await press(/not yet/i);
    const missing = screen.getByLabelText(/What was missing/);
    type(missing, 'first answer');
    const feedback = hold();
    await press(/send feedback/i);
    expect(missing).toBeDisabled();
    await feedback({ status: 500, body: {} });
    expect(missing).toBeEnabled();
  });

  it('idea and strategy brief', async () => {
    await openHandoff();
    fillBrief();
    const brief = hold();
    await press(/send to the synthex strategy team/i);
    expect(screen.getByLabelText(/Share this brief/)).toBeDisabled();
    await brief({ status: 500, body: {} });
    expect(screen.getByLabelText(/Share this brief/)).toBeEnabled();

    const idea = screen.getByPlaceholderText(/better product images/);
    type(idea, 'We want more weekday bookings.');
    const expand = hold();
    await press(/find different directions/i);
    expect(idea).toBeDisabled();
    await expand({ status: 500, body: {} });
    expect(idea).toBeEnabled();
  });
});

it('before the page is ready a form cannot be sent, and never through the address bar', () => {
  const html = document.createElement('div');
  html.innerHTML = renderToString(<ContactForm initialSubject="support" />);
  expect(html.querySelector('form')!.method).toBe('post');
  document.body.append(html);
  expect(html.querySelector('button[type=submit]')).toBeDisabled();
  html.remove();
});

describe('only a real receipt is a receipt', () => {
  it.each([
    ['a blank id', { id: '' }],
    ['an id beside an error', { id: 'x', error: 'not received' }],
  ])('testimonial: %s', async (_name, body) => {
    await openTestimonial();
    fillTestimonial();
    next({ body });
    await press(/submit testimonial/i);
    expect(screen.queryByText('Thank you!')).toBeNull();
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it('testimonial page: a broken description of the form can be retried', async () => {
    await openTestimonial({ body: { ...CONFIG, subtitle: { odd: true } } });
    expect(screen.getByRole('button', { name: /try again/i })).toBeVisible();
  });

  it.each([
    ['a blank caption', { caption: ' ', tier: 'free' }],
    ['a caption with no source', { caption: 'Hello' }],
  ])('caption demo: %s', async (_name, body) => {
    render(<CaptionDemo />);
    type(screen.getByLabelText('Business name'), 'Bakery');
    next({ body });
    await press(/generate caption/i);
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it.each([
    ['an empty map', { scanId: 'scan_123456789', map: {} }],
    ['a blank scan', { scanId: '', map: MAP }],
  ])('map: %s', async (_name, body) => {
    render(<OpportunityMapExperience />);
    type(screen.getByLabelText(/Website, social/), 'https://bakery.example');
    next({ body });
    await press(/build my free map/i);
    expect(screen.getByRole('alert')).toBeVisible();
  });

  it.each([
    [
      'an empty direction',
      'w',
      { ...INTENTSCAPE_DEMO_MAP, hypotheses: [null] },
    ],
    ['a blank workspace', ' ', INTENTSCAPE_DEMO_MAP],
  ])('idea explorer: %s', async (_name, workspaceId, visionMap) => {
    render(<IntentScapeProductTour />);
    type(
      screen.getByPlaceholderText(/better product images/),
      'We want more weekday bookings.'
    );
    next({ body: { workspaceId, acceptedVision: { visionMap } } });
    await press(/find different directions/i);
    expect(screen.getByRole('alert')).toBeVisible();
  });
});

it('a second map request that changed nothing says so and keeps the new details', async () => {
  await openMap();
  fillHandoff('b@example.test');
  next({ body: { ok: true, alreadySubmitted: true } });
  await press(/continue with this map/i);
  expect(screen.queryByText('Your context is preserved.')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(/already have/i);
  expect(screen.getByLabelText('Work email')).toHaveValue('b@example.test');
});

it('choosing Yes sends only Yes, not an abandoned complaint, and shows the thank-you', async () => {
  await openMap();
  await press(/not yet/i);
  type(screen.getByLabelText(/What was missing/), 'a draft I dropped');
  scrolled.mockClear();
  next({ body: { ok: true } });
  await press(/yes, it did/i);
  expect(sentBody()).toEqual({ scanId: 'scan_123456789', useful: true });
  expect(screen.getByText(/This will guide what/)).toBeVisible();
  expect(scrolled).toHaveBeenCalled();
});

it('choosing another direction withdraws the approval, so a brief never mixes two', async () => {
  const other = INTENTSCAPE_DEMO_MAP.hypotheses[1];
  const cards = () =>
    screen
      .getAllByRole('button')
      .filter(b => b.textContent?.includes(other.title));
  await openHandoff();
  const ways = cards().length;
  expect(ways).toBeGreaterThan(0);
  for (let i = 0; i < ways; i += 1) {
    document.body.innerHTML = '';
    await openHandoff();
    expect(screen.getByText(/download my vision brief/i)).toBeVisible();
    await act(async () => {
      fireEvent.click(cards()[i]);
    });
    expect(screen.queryByText(/download my vision brief/i)).toBeNull();
  }
});

it('long campaign tags in the link never block a form', async () => {
  window.history.replaceState({}, '', `/?utm_campaign=${'c'.repeat(150)}`);
  await openMap();
  expect(sentBody().campaign).toHaveLength(100);
});

describe('waiting and refusals', () => {
  it('says how long to wait when the server knows', async () => {
    render(<ContactForm />);
    fillContact();
    next({ status: 429, body: {}, retryAfter: '3600' });
    await press(/send request/i);
    expect(screen.getByRole('alert')).toHaveTextContent('60 minutes');
  });

  it('a busy testimonial page asks the person to wait', async () => {
    await openTestimonial({ status: 429, body: {} });
    expect(screen.getByRole('heading')).toHaveTextContent(/busy/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeVisible();
  });

  it('an empty file is refused, not dropped', async () => {
    await openTestimonial();
    fillTestimonial();
    URL.createObjectURL = () => 'blob:x';
    fireEvent.change(document.querySelector('input[accept^="image"]')!, {
      target: { files: [new File([], 'empty.jpg', { type: 'image/jpeg' })] },
    });
    await press(/submit testimonial/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/empty\.jpg/);
  });

  it('brings a repeated refusal on screen again', async () => {
    const settle = () => act(() => new Promise(r => setTimeout(r, 5)));
    await openTestimonial();
    await press(/submit testimonial/i);
    await settle();
    scrolled.mockClear();
    type(screen.getByPlaceholderText('Jane Smith'), 'Sam');
    await press(/submit testimonial/i);
    await settle();
    expect(scrolled).toHaveBeenCalled();
  });
});

it('the idea explorer refuses twelve spaces before anything is sent', async () => {
  render(<IntentScapeProductTour />);
  type(screen.getByPlaceholderText(/better product images/), ' '.repeat(12));
  await press(/find different directions/i);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/describe your idea/i);
});

it('an old confirmation goes away when a new message is started', async () => {
  render(<ContactForm />);
  fillContact();
  next({ body: { success: true } });
  await press(/send request/i);
  expect(screen.getByRole('status')).toBeVisible();
  type(screen.getByLabelText('Message'), 'second');
  expect(screen.queryByRole('status')).toBeNull();
});

it.each([
  ['a page of HTML', { body: '<h1>x</h1>' }],
  ['null', { body: null }],
])('the testimonial title survives %s', async (_name, reply) => {
  next(reply);
  expect(
    await generateMetadata({ params: Promise.resolve({ token: 't' }) })
  ).toMatchObject({ title: 'Share Your Experience', robots: { index: false } });
});
