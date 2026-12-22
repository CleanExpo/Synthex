/**
 * UNI-4241, UNI-4243, UNI-4247: three small faults found by the full journey
 * audit of 22/12/2026.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import fs from 'fs';
import path from 'path';

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ back: mockBack, push: mockPush }),
}));

const mockVital = jest.fn();
jest.mock('web-vitals', () => ({
  onCLS: (cb: unknown) => mockVital('CLS', cb),
  onFCP: (cb: unknown) => mockVital('FCP', cb),
  onINP: (cb: unknown) => mockVital('INP', cb),
  onLCP: (cb: unknown) => mockVital('LCP', cb),
  onTTFB: (cb: unknown) => mockVital('TTFB', cb),
}));

const mockTrackAction = jest.fn();
jest.mock('@/lib/monitoring', () => ({
  getMonitoring: () => ({ trackAction: mockTrackAction }),
}));

import NotFound from '@/app/not-found';
import { PerformanceMonitor } from '@/components/PerformanceMonitor';
import { collectWebVitals } from '@/lib/performance';

const flush = () =>
  act(() => new Promise<void>(resolve => setTimeout(resolve, 50)));

function clearConsent() {
  document.cookie = 'cookie-consent=; max-age=0; path=/';
}

describe('Go Back on the not-found page (UNI-4241)', () => {
  const setHistoryLength = (length: number) =>
    Object.defineProperty(window.history, 'length', {
      configurable: true,
      value: length,
    });

  beforeEach(() => {
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    delete (window.history as unknown as Record<string, unknown>).length;
  });

  it('returns to the previous page', () => {
    setHistoryLength(3);
    render(<NotFound />);
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('goes to the home page when there is no previous page', () => {
    setHistoryLength(1);
    render(<NotFound />);
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    expect(mockPush).toHaveBeenCalledWith('/');
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe('private-link pages are hidden from search (UNI-4243)', () => {
  it.each(['app/invite/layout.tsx', 'app/credential-intake/layout.tsx'])(
    '%s asks search engines not to index or follow',
    file => {
      const full = path.join(process.cwd(), file);
      expect(fs.existsSync(full)).toBe(true);
      expect(require(full).metadata.robots).toEqual({
        index: false,
        follow: false,
      });
    }
  );
});

describe('speed readings wait for cookie consent (UNI-4247)', () => {
  beforeEach(clearConsent);
  afterEach(clearConsent);

  it('starts nothing before a choice is made', async () => {
    render(<PerformanceMonitor />);
    await flush();
    expect(mockVital).not.toHaveBeenCalled();
  });

  it('starts nothing after cookies are declined', async () => {
    document.cookie = 'cookie-consent=declined; path=/';
    render(<PerformanceMonitor />);
    await flush();
    expect(mockVital).not.toHaveBeenCalled();
  });

  it('starts when cookies were already accepted', async () => {
    document.cookie = 'cookie-consent=accepted; path=/';
    render(<PerformanceMonitor />);
    await waitFor(() => expect(mockVital).toHaveBeenCalledTimes(5));
  });

  it('starts once when cookies are accepted on the page', async () => {
    render(<PerformanceMonitor />);
    await flush();
    act(() => {
      window.dispatchEvent(new Event('cookie-consent-accepted'));
      window.dispatchEvent(new Event('cookie-consent-accepted'));
    });
    await flush();
    expect(mockVital).toHaveBeenCalledTimes(5);
  });

  it('stops listening once removed from the page', async () => {
    const { unmount } = render(<PerformanceMonitor />);
    unmount();
    window.dispatchEvent(new Event('cookie-consent-accepted'));
    await flush();
    expect(mockVital).not.toHaveBeenCalled();
  });

  it('leaves the address query out of what it sends', () => {
    const env = process.env as Record<string, string | undefined>;
    const before = env.NODE_ENV;
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    env.NODE_ENV = 'production';
    global.fetch = fetchMock as unknown as typeof fetch;
    window.history.pushState({}, '', '/invite/accept?ref=example#part');
    try {
      collectWebVitals({
        name: 'CLS',
        value: 0,
        rating: 'good',
        delta: 0,
        id: 'v1',
        navigationType: 'navigate',
      });
      const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(sent.url).toBe(`${window.location.origin}/invite/accept`);
    } finally {
      env.NODE_ENV = before;
      global.fetch = originalFetch;
      window.history.pushState({}, '', '/');
    }
  });
});
