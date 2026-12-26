/**
 * SYN-1504 — no runtime file may name an OpenAI model that shuts down within 60 days.
 *
 * Shutdown dates and IDs are copied from the "Upcoming deprecations" table of
 * https://developers.openai.com/api/docs/deprecations (read 25/12/2026), e.g.
 *   "Jan 14, 2027" | "`gpt-4o`, `gpt-4o-2024-08-06`, `gpt-4o-2024-11-20`" | ... | "`gpt-6-luna`"
 *   "Feb 26, 2027" | "`whisper-1`" | ... | "`gpt-live-transcribe` or `gpt-transcribe`"
 * When OpenAI adds rows, add them here; never remove a row to make this pass.
 *
 * Rules, stated so nothing is skipped silently:
 * - An ID counts only as a whole model name (a dated snapshot suffix such as
 *   -2024-07-18 also counts). gpt-4o does not match gpt-4o-mini.
 * - Comment lines (//, *, #) are prose, not requests, and are not scanned.
 * - OpenRouter IDs ("openai/gpt-4o") go to OpenRouter, not to OpenAI, and their
 *   availability there is not verified. They are pinned in their own list below,
 *   so a new one fails this test instead of passing unseen.
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';

import { getLatestModel, getModel } from '@/lib/ai/model-registry';
import { OPENAI_DEFAULT_TEXT_MODEL } from '@/lib/ai/providers/openai-provider';

const SHUTDOWNS: Array<{ date: string; ids: string[] }> = [
  { date: '2027-01-06', ids: ['tts-1', 'tts-1-hd', 'gpt-4o-mini-tts'] },
  {
    date: '2027-01-14',
    ids: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini'],
  },
  {
    date: '2027-01-20',
    ids: [
      'gpt-realtime',
      'gpt-audio',
      'gpt-4o-audio',
      'gpt-4o-realtime',
      'gpt-realtime-mini',
      'gpt-audio-mini',
      'gpt-4o-mini-realtime',
      'gpt-4o-mini-audio',
      'gpt-4o-mini-transcribe-2025-03-20',
    ],
  },
  { date: '2027-02-01', ids: ['gpt-5.5-cyber-preview'] },
  { date: '2027-02-10', ids: ['gpt-image-2'] },
  {
    date: '2027-02-26',
    ids: [
      'whisper-1',
      'gpt-4o-transcribe',
      'gpt-4o-mini-transcribe',
      'gpt-4o-transcribe-diarize',
    ],
  },
];

const HORIZON_DAYS = 60;
const DAY_MS = 86_400_000;

const ROOT = process.cwd();
const RUNTIME_DIRS = [
  'app',
  'lib',
  'components',
  'config',
  'hooks',
  'services',
  'src',
  'utils',
];
const RUNTIME_FILES = [
  'middleware.ts',
  '.env.example',
  '.claude/provider-registry.json',
];
const EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/;
const SKIP_PATH = /(^|\/)(__tests__|__mocks__)\//;
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const COMMENT_LINE = /^\s*(\/\/|\/?\*|#)/;

/** OpenRouter-routed IDs known on 25/12/2026; see the rule in the header. */
const KNOWN_OPENROUTER_HITS = [
  'components/settings/ai-credentials-manager.tsx: openai/gpt-4o',
  'components/settings/ai-credentials-manager.tsx: openai/gpt-4o-mini',
];

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function idPattern(id: string, prefix: string): RegExp {
  return new RegExp(
    `${prefix}${escape(id)}(?:-\\d{4}-\\d{2}-\\d{2})?(?![\\w.-])`
  );
}

/** Tracked runtime files, repo-relative (git keeps untracked scratch out of the scan). */
function runtimeFiles(): string[] {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--', ...RUNTIME_DIRS, ...RUNTIME_FILES],
    { cwd: ROOT, encoding: 'utf8' }
  );
  return out
    .split('\0')
    .filter(Boolean)
    .filter(
      f =>
        RUNTIME_FILES.includes(f) ||
        (EXTENSIONS.test(f) && !SKIP_FILE.test(f) && !SKIP_PATH.test(f))
    );
}

let cache: Array<{ path: string; text: string }> | undefined;
function readRuntimeFiles(): Array<{ path: string; text: string }> {
  cache ??= runtimeFiles().map(f => ({
    path: f,
    text: readFileSync(join(ROOT, f), 'utf8'),
  }));
  return cache;
}

export function dueIds(now: Date): string[] {
  const limit = now.getTime() + HORIZON_DAYS * DAY_MS;
  return SHUTDOWNS.filter(
    s => new Date(`${s.date}T00:00:00Z`).getTime() <= limit
  ).flatMap(s => s.ids);
}

export function findHits(
  files: Array<{ path: string; text: string }>,
  ids: string[],
  prefix: string
): string[] {
  const patterns = ids.map(id => ({ id, re: idPattern(id, prefix) }));
  const hits: string[] = [];
  for (const { path, text } of files) {
    text.split('\n').forEach((line, i) => {
      if (COMMENT_LINE.test(line)) return;
      for (const { id, re } of patterns) {
        if (re.test(line)) hits.push(`${path}:${i + 1}: ${id}`);
      }
    });
  }
  return hits;
}

const DIRECT = '(?<![\\w./-])';
const OPENROUTER = '(?<![\\w.-])openai/';

describe('SYN-1504 OpenAI shutdown scan', () => {
  it('the scan reaches the provider file (positive control)', () => {
    const files = runtimeFiles();
    expect(files).toContain('lib/ai/providers/openai-provider.ts');
    expect(files).toContain('app/api/demo/caption/route.ts');
    expect(files).toContain('.env.example');
  });

  it('flags a planted shutting-down ID and ignores comments and longer names', () => {
    const planted = [
      {
        path: 'x.ts',
        text: "const m = 'gpt-4o';\n// gpt-4o in prose\nconst n = 'gpt-4o-mini-tts';",
      },
    ];
    expect(findHits(planted, ['gpt-4o'], DIRECT)).toEqual(['x.ts:1: gpt-4o']);
    expect(
      findHits(
        [{ path: 'e', text: 'OPENAI_MODEL_FAST=gpt-4o-mini' }],
        ['gpt-4o-mini'],
        DIRECT
      )
    ).toHaveLength(1);
    expect(
      findHits(
        [{ path: 's', text: "m = 'gpt-4o-mini-2024-07-18'" }],
        ['gpt-4o-mini'],
        DIRECT
      )
    ).toHaveLength(1);
  });

  it('applies the 60-day window at its boundary', () => {
    // whisper-1 shuts 26/02/2027: 63 days after 25/12/2026, 60 days after 28/12/2026.
    expect(dueIds(new Date('2026-12-25T00:00:00Z'))).not.toContain('whisper-1');
    expect(dueIds(new Date('2026-12-28T00:00:00Z'))).toContain('whisper-1');
    expect(dueIds(new Date('2026-12-25T00:00:00Z'))).toContain('gpt-4o-mini');
  });

  it('no runtime file names an OpenAI model shutting down within 60 days of today', () => {
    const files = readRuntimeFiles();
    expect(findHits(files, dueIds(new Date()), DIRECT)).toEqual([]);
  });

  // The registry spells OpenAI's gpt-4o as gpt-4-o, which the text scan above
  // cannot match, so its default is checked by value.
  it('the registry default for OpenAI is the live fallback model, with a price', () => {
    const latest = getLatestModel('openai').id;
    expect(latest).toBe(OPENAI_DEFAULT_TEXT_MODEL);
    expect(dueIds(new Date())).not.toContain(
      latest.replace(/^gpt-4-o/, 'gpt-4o')
    );
    expect(
      getModel('openai', OPENAI_DEFAULT_TEXT_MODEL)?.costPer1kTokens
    ).toEqual({ input: 0.0001, output: 0.0005 });
  });

  it('OpenRouter-routed IDs for shutting-down models match the known list exactly', () => {
    const files = readRuntimeFiles();
    const hits = findHits(files, dueIds(new Date()), OPENROUTER).map(h =>
      h.replace(/:\d+: /, ': openai/')
    );
    expect([...new Set(hits)].sort()).toEqual(
      [...KNOWN_OPENROUTER_HITS].sort()
    );
  });
});
