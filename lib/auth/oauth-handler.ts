/**
 * OAuth Handler for Social Login Integration
 * Provides a unified interface for OAuth authentication
 */

import type { ReactElement } from 'react';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';

interface OAuthProvider {
  name: string;
  icon?: (props: { className?: string }) => ReactElement;
  platform: string;
}

export const oauthProviders: OAuthProvider[] = [
  { name: 'Google', platform: 'google' },
  { name: 'GitHub', platform: 'github' },
  { name: 'Twitter', platform: 'twitter' },
  { name: 'LinkedIn', platform: 'linkedin' },
  { name: 'Facebook', platform: 'facebook' },
];

/**
 * Initiates OAuth flow for a given provider
 */
export async function signInWithOAuth(provider: string) {
  try {
    const isDemoMode = false;

    if (isDemoMode) {
      toast.error(
        `${provider} login is not configured. Please contact support.`
      );
      return;
    }

    // Get current user email if logged in (for linking accounts)
    const userStr = localStorage.getItem('user');
    const user = userStr ? JSON.parse(userStr) : null;

    // Call our OAuth API endpoint
    // Authentication is handled via httpOnly cookies (credentials: 'include')
    const response = await fetch(
      `/api/auth/oauth/${provider.toLowerCase()}${user?.email ? `?email=${user.email}` : ''}`,
      {
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include', // Send httpOnly auth cookies automatically
      }
    );

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || `Failed to connect with ${provider}`);
    }

    const data = await response.json();

    if (data.authorizationUrl) {
      // Redirect to OAuth provider
      window.location.href = data.authorizationUrl;
    } else {
      throw new Error('No authorization URL received');
    }
  } catch (error) {
    logger.error(`OAuth ${provider} error`, error);

    // Provide helpful error messages
    if (
      error instanceof Error
        ? error.message
        : String(error)?.includes('not configured')
    ) {
      toast.error(
        `${provider} login is not set up yet. Please use email/password or demo login.`
      );
    } else if (
      error instanceof Error
        ? error.message
        : String(error)?.includes('CLIENT_ID')
    ) {
      toast.error(
        `${provider} OAuth is not configured. Contact support for assistance.`
      );
    } else {
      toast.error(
        error instanceof Error
          ? error.message
          : String(error) || `Failed to connect with ${provider}`
      );
    }
  }
}

/**
 * Handles OAuth callback after redirect
 */
export async function handleOAuthCallback(
  platform: string,
  code: string,
  state: string
) {
  try {
    const response = await fetch(`/api/auth/oauth/${platform}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include', // Receive httpOnly auth cookies from server
      body: JSON.stringify({ code, state }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'OAuth callback failed');
    }

    const data = await response.json();

    if (data.success) {
      toast.success(`Successfully connected to ${platform}!`);

      // Redirect to dashboard or integrations page
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- SYN-1493
      window.location.href = '/dashboard/integrations';
    } else {
      throw new Error(data.error || 'OAuth connection failed');
    }
  } catch (error) {
    logger.error('OAuth callback error', error);
    toast.error(
      error instanceof Error
        ? error.message
        : String(error) || 'Failed to complete OAuth connection'
    );

    // Redirect to login on error
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- SYN-1493
    window.location.href = '/login';
  }
}

/**
 * Disconnects an OAuth provider
 */
export async function disconnectOAuth(platform: string) {
  try {
    // Authentication is handled via httpOnly cookies (credentials: 'include')
    const response = await fetch(`/api/integrations/${platform}/connect`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include', // Send httpOnly auth cookies automatically
    });

    if (!response.ok) {
      throw new Error('Failed to disconnect');
    }

    toast.success(`${platform} disconnected successfully`);
    return true;
  } catch (error) {
    logger.error('Disconnect error', error);
    toast.error(`Failed to disconnect ${platform}`);
    return false;
  }
}

/**
 * Checks if a provider is connected
 */
export async function isProviderConnected(platform: string): Promise<boolean> {
  try {
    // Authentication is handled via httpOnly cookies (credentials: 'include')
    const response = await fetch(`/api/integrations/${platform}/status`, {
      credentials: 'include', // Send httpOnly auth cookies automatically
    });

    if (!response.ok) return false;

    const data = await response.json();
    return data.connected === true;
  } catch {
    return false;
  }
}
