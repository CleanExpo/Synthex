/**
 * SYN-1486: a failed social-account connection must be visible on both
 * landing pages, and the address must be cleaned up afterwards.
 */
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/dashboard',
}));
jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));
jest.mock('swr', () => ({
  __esModule: true,
  default: () => ({ data: undefined, mutate: jest.fn() }),
}));
jest.mock('@/hooks/useActiveBusiness', () => ({
  useActiveBusiness: () => ({ activeOrganizationId: 'org-1' }),
}));
jest.mock('@/hooks/use-social-connections', () => ({
  useSocialConnections: () => ({
    connections: [],
    summary: {},
    isLoading: false,
    connect: jest.fn(),
    disconnect: jest.fn(),
    mutate: jest.fn(),
  }),
}));
jest.mock('@/components/calendar/ShadowLiveToggle', () => ({
  ShadowLiveToggle: () => null,
}));
jest.mock('@/hooks/use-settings-data', () => ({
  isEnterprisePlan: () => false,
  useSettingsData: () => ({
    isSaving: false,
    isExporting: false,
    handleExportData: jest.fn(),
    handleSave: jest.fn(),
  }),
}));
jest.mock('@/components/settings', () => {
  const tab = (name: string) => {
    const Tab = () => <div data-testid={`tab-${name}`} />;
    Tab.displayName = `Tab-${name}`;
    return Tab;
  };
  return {
    ProfileTab: tab('profile'),
    NotificationsTab: tab('notifications'),
    IntegrationsTab: tab('integrations'),
    PrivacyTab: tab('privacy'),
    BillingTab: tab('billing'),
    BrandingTab: tab('branding'),
    AdvancedTab: tab('advanced'),
  };
});

import PlatformsPage from '@/app/dashboard/platforms/page';
import SettingsPage from '@/app/dashboard/settings/page';
import { toast } from 'sonner';
import {
  GENERIC_OAUTH_RETURN_MESSAGE,
  resolveOAuthReturnError,
} from '@/lib/dashboard/oauth-return-errors';

const PAGES = [
  ['platforms', '/dashboard/platforms', PlatformsPage],
  ['settings', '/dashboard/settings', SettingsPage],
] as const;

function visit(path: string, query: string) {
  window.history.replaceState({}, '', `${path}${query}`);
}

describe.each(PAGES)('%s page after a connection attempt', (_n, path, Page) => {
  beforeEach(() => jest.clearAllMocks());

  it('shows a fixed message and how to retry for a known error, then cleans the address', async () => {
    visit(
      path,
      '?error=Failed%20to%20store%20platform%20connection.%20Please%20try%20again.'
    );
    const { rerender } = render(<Page />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('could not save it');
    expect(alert).toHaveTextContent('try again');
    await waitFor(() => expect(window.location.search).not.toContain('error'));
    // The page renders again once the address is clean. The message must stay.
    rerender(<Page />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not save it');
  });

  it('shows the new message when a second attempt fails on the open page', async () => {
    visit(path, '?error=oauth_session_mismatch');
    const { rerender } = render(<Page />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'sign-in changed'
    );
    visit(path, '?error=Authentication%20failed');
    rerender(<Page />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('did not approve')
    );
    expect(window.location.search).not.toContain('error');
  });

  it('shows the generic message for an unknown code and never echoes address text', async () => {
    visit(path, '?error=%3Cb%3Eevil-text-from-url%3C%2Fb%3E');
    render(<Page />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(GENERIC_OAUTH_RETURN_MESSAGE.message);
    expect(document.body.textContent).not.toContain('evil-text-from-url');
  });

  it('explains oauth_session_mismatch', async () => {
    visit(path, '?error=oauth_session_mismatch');
    render(<Page />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'sign-in changed'
    );
  });

  it('keeps other address parameters and can be dismissed', async () => {
    visit(path, '?tab=integrations&highlight=x&error=oauth_session_mismatch');
    render(<Page />);
    await screen.findByRole('alert');
    expect(window.location.search).toContain('tab=integrations');
    expect(window.location.search).toContain('highlight=x');
    expect(window.location.search).not.toContain('error');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows no error notice for an ordinary visit', () => {
    visit(path, '');
    render(<Page />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('successful return', () => {
  beforeEach(() => jest.clearAllMocks());

  it('platforms: toasts success, no error notice, drops connected from the address', async () => {
    visit('/dashboard/platforms', '?connected=twitter');
    render(<PlatformsPage />);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Connected to twitter!')
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(window.location.search).not.toContain('connected');
  });

  it('settings: opens the requested tab with no error notice', () => {
    visit('/dashboard/settings', '?tab=integrations&ga4=connected');
    render(<SettingsPage />);
    expect(screen.getByTestId('tab-integrations')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('settings: a failed return keeps the open tab', async () => {
    visit(
      '/dashboard/settings',
      '?tab=integrations&error=oauth_session_mismatch'
    );
    render(<SettingsPage />);
    await screen.findByRole('alert');
    expect(screen.getByTestId('tab-integrations')).toBeInTheDocument();
  });
});

describe('resolveOAuthReturnError', () => {
  it('has a fixed message for every value the callback route sends', () => {
    const sent = [
      'Authentication session expired. Please try connecting again.',
      'Platform not configured. Please contact your administrator.',
      'Failed to store platform connection. Please try again.',
      'Authentication failed. Please try again.',
      'Authentication failed',
      'Unsupported platform: myspace',
      'oauth_session_mismatch',
    ];
    for (const raw of sent) {
      const r = resolveOAuthReturnError(raw);
      expect(r).not.toBeNull();
      expect(r).not.toBe(GENERIC_OAUTH_RETURN_MESSAGE);
    }
  });
  it('uses the generic message for unknown and prototype-like values', () => {
    expect(resolveOAuthReturnError('whatever')).toBe(
      GENERIC_OAUTH_RETURN_MESSAGE
    );
    expect(resolveOAuthReturnError('constructor')).toBe(
      GENERIC_OAUTH_RETURN_MESSAGE
    );
    expect(resolveOAuthReturnError('')).toBeNull();
    expect(resolveOAuthReturnError(null)).toBeNull();
  });
});
