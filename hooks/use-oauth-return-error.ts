'use client';

/**
 * Reads `?error=` once from the address after a failed social-account
 * connection, keeps the fixed message in state, then removes `error` from the
 * address while leaving every other parameter (for example `tab`) in place.
 * SYN-1486.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  resolveOAuthReturnError,
  type OAuthReturnMessage,
} from '@/lib/dashboard/oauth-return-errors';

export function useOAuthReturnError(): {
  notice: OAuthReturnMessage | null;
  dismiss: () => void;
} {
  const searchParams = useSearchParams();
  const [notice, setNotice] = useState<OAuthReturnMessage | null>(null);
  const raw = searchParams.get('error');

  useEffect(() => {
    if (raw === null) return;
    setNotice(resolveOAuthReturnError(raw));
    const url = new URL(window.location.href);
    url.searchParams.delete('error');
    window.history.replaceState({}, '', url.toString());
  }, [raw]);

  const dismiss = useCallback(() => setNotice(null), []);
  return { notice, dismiss };
}
