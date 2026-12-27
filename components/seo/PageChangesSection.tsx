'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Search } from '@/components/icons';
import { useGSCProperties } from '@/hooks/useGSCProperties';
import type { PageChanges, PageFigures } from '@/lib/google/gsc-page-changes';

const DAY = 86_400_000;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * The latest seven days Google has finished (it runs two to three days behind),
 * against the same weekdays four weeks earlier.
 */
export function defaultPeriods(now: number = Date.now()) {
  const afterEnd = now - 3 * DAY;
  return {
    beforeStart: isoDay(afterEnd - 34 * DAY),
    beforeEnd: isoDay(afterEnd - 28 * DAY),
    afterStart: isoDay(afterEnd - 6 * DAY),
    afterEnd: isoDay(afterEnd),
  };
}

const DATE_FIELDS = [
  ['beforeStart', 'Before: first day'],
  ['beforeEnd', 'Before: last day'],
  ['afterStart', 'After: first day'],
  ['afterEnd', 'After: last day'],
] as const;

const position = (figures: PageFigures) =>
  figures.position === null ? 'not listed' : figures.position.toFixed(1);

export function PageChangesSection() {
  const {
    properties,
    primaryProperty,
    isLoading: sitesLoading,
    error: sitesError,
  } = useGSCProperties();
  const [chosenSite, setChosenSite] = useState('');
  const [periods, setPeriods] = useState(() => defaultPeriods());
  const [changes, setChanges] = useState<PageChanges | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const siteUrl = chosenSite || primaryProperty?.siteUrl || '';

  const compare = async () => {
    setLoading(true);
    setError(null);
    setChanges(null);
    try {
      const response = await fetch(
        `/api/seo/search-console/page-changes?${new URLSearchParams({ siteUrl, ...periods })}`,
        { credentials: 'include' }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const details = Object.values(data.details ?? {}).flat();
        throw new Error(
          details.length
            ? details.join('. ')
            : data.error || `HTTP ${response.status}`
        );
      }
      setChanges(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  if (sitesLoading) {
    return <p className="text-sm text-gray-300">Loading your sites...</p>;
  }
  if (sitesError) {
    return (
      <p role="alert" className="text-sm text-red-400">
        Your connected sites could not be loaded.
      </p>
    );
  }
  if (properties.length === 0) {
    return (
      <p className="text-sm text-gray-300">
        No Search Console sites are connected to this business.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-5">
        <label className="text-xs text-gray-300 md:col-span-5">
          Site
          <select
            value={siteUrl}
            disabled={loading}
            onChange={e => {
              setChosenSite(e.target.value);
              setChanges(null);
            }}
            className="mt-1 block w-full rounded-md border border-white/10 bg-surface-base px-3 py-2 text-sm text-white"
          >
            {properties.map(p => (
              <option key={p.id} value={p.siteUrl}>
                {p.siteUrl}
              </option>
            ))}
          </select>
        </label>
        {DATE_FIELDS.map(([field, label]) => (
          <label key={field} className="text-xs text-gray-300">
            {label}
            <Input
              type="date"
              value={periods[field]}
              disabled={loading}
              onChange={e => {
                setPeriods({ ...periods, [field]: e.target.value });
                setChanges(null);
              }}
              className="mt-1 bg-white/5 border-white/10 text-white"
            />
          </label>
        ))}
        <Button
          onClick={compare}
          disabled={loading || !siteUrl}
          className="self-end bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 text-white"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <Search className="w-4 h-4 mr-2" />
          )}
          {loading ? 'Comparing...' : 'Compare'}
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-sm"
        >
          {error}
        </div>
      )}

      {changes && (
        <div className="space-y-3">
          <p className="text-sm text-gray-300">
            {changes.losingPages === 0
              ? `None of the ${changes.comparedPages} pages Google listed lost clicks or views.`
              : `${changes.losingPages} of ${changes.comparedPages} pages lost clicks or views.`}
            {changes.losses.length < changes.losingPages &&
              ` Showing the ${changes.losses.length} biggest losses.`}
            {changes.truncated &&
              ' This site has more pages than Google returns at once, so some are missing.'}
          </p>
          {changes.losses.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-gray-300">
                    <th className="text-left py-3 px-2 font-medium">Page</th>
                    <th className="text-right py-3 px-2 font-medium">Clicks</th>
                    <th className="text-right py-3 px-2 font-medium">
                      Times shown
                    </th>
                    <th className="text-right py-3 px-2 font-medium">
                      Position
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {changes.losses.map(({ page, before, after }) => (
                    <tr key={page} className="border-b border-white/5">
                      <td className="py-2.5 px-2 text-white font-mono text-xs break-all">
                        {page}
                      </td>
                      <td className="py-2.5 px-2 text-right text-orange-400 whitespace-nowrap">
                        {before.clicks} to {after.clicks}
                      </td>
                      <td className="py-2.5 px-2 text-right text-gray-300 whitespace-nowrap">
                        {before.impressions} to {after.impressions}
                      </td>
                      <td className="py-2.5 px-2 text-right text-gray-300 whitespace-nowrap">
                        {position(before)} to {position(after)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-gray-400">
            &ldquo;Not listed&rdquo; means Google gave no figures for that page
            in that period. Page figures don&rsquo;t add up exactly to the
            whole-site totals, because Google counts them differently.
          </p>
        </div>
      )}
    </div>
  );
}
