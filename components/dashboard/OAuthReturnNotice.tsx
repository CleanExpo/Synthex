'use client';

import { AlertCircle } from '@/components/icons';
import type { OAuthReturnMessage } from '@/lib/dashboard/oauth-return-errors';

export function OAuthReturnNotice({
  notice,
  onDismiss,
}: {
  notice: OAuthReturnMessage | null;
  onDismiss: () => void;
}) {
  if (!notice) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-3 border-[0.5px] border-red-500/30 bg-red-500/[0.06] rounded-sm px-4 py-3"
    >
      <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0 text-red-400" />
      <div className="flex-1 text-sm leading-relaxed">
        <p className="text-white/80">{notice.message}</p>
        <p className="text-white/50 mt-0.5">{notice.retry}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="text-xs text-white/50 hover:text-white/80 transition-colors"
      >
        Dismiss
      </button>
    </div>
  );
}
