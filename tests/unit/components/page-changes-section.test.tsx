import { fireEvent, render, screen } from '@testing-library/react';
import {
  defaultPeriods,
  PageChangesSection,
} from '@/components/seo/PageChangesSection';

jest.mock('@/hooks/useGSCProperties', () => {
  const site = { id: '1', siteUrl: 'https://carsi.com.au/' };
  return {
    useGSCProperties: () => ({ properties: [site], primaryProperty: site }),
  };
});

const reply = (ok: boolean, body: unknown) => {
  global.fetch = jest.fn(async () => ({
    ok,
    status: ok ? 200 : 400,
    json: async () => body,
  })) as never;
};

it('compares the last seven finished days with the same weekdays earlier', () => {
  expect(defaultPeriods(Date.parse('2026-12-28T04:00:00Z'))).toEqual({
    beforeStart: '2026-11-21',
    beforeEnd: '2026-11-27',
    afterStart: '2026-12-19',
    afterEnd: '2026-12-25',
  });
});

it('shows each losing page and marks one Google no longer lists', async () => {
  reply(true, {
    losses: [
      {
        page: 'https://carsi.com.au/courses',
        before: { clicks: 4, impressions: 90, position: 8.2 },
        after: { clicks: 0, impressions: 0, position: null },
      },
    ],
    losingPages: 1,
    comparedPages: 12,
    truncated: false,
  });
  render(<PageChangesSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(
    await screen.findByText('https://carsi.com.au/courses')
  ).toBeInTheDocument();
  expect(screen.getByText('4 to 0')).toBeInTheDocument();
  expect(screen.getByText('8.2 to not listed')).toBeInTheDocument();
});

it('shows why a comparison was refused', async () => {
  reply(false, {
    error: 'Validation failed',
    details: { afterEnd: ['Both periods must be the same number of days'] },
  });
  render(<PageChangesSection />);
  fireEvent.click(screen.getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Both periods must be the same number of days'
  );
});
