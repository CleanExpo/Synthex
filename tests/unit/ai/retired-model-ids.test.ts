/**
 * UNI model audit 19/12/2026 — no shut-down or non-existent model ID may be sent.
 *
 * [VERIFIED] sources, read 19/12/2026:
 *   Gemini API: https://ai.google.dev/gemini-api/docs/models — no gemini-3.1-flash;
 *     3.1 Pro served only as gemini-3.1-pro-preview; gemini-2.5-flash deprecated.
 *   Vertex: https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions
 *     — gemini-1.x and gemini-2.0-* retired.
 *   OpenRouter: https://openrouter.ai/api/v1/models — lists no google/gemini-2.5-flash,
 *     google/gemini-2.0-flash, google/gemini-3.1-flash or google/gemini-3.1-pro.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const RETIRED: RegExp[] = [
  /\bgemini-pro(?:-vision)?(?![\w.-])/,
  /\bgemini-1\.[05][\w.-]*/,
  /\bgemini-2\.0-[\w-]+/,
  /\bgemini-2\.5-(?:flash|pro)(?![\w.-])/,
  /\bgemini-3\.1-(?:pro|flash)(?![\w.-])/,
];

// Files that pick the model a request is sent to. Cost tables and the registry's
// deprecated entries name old IDs on purpose and are not listed here.
const MODEL_FILES = [
  'app/api/demo/caption/route.ts',
  'components/settings/ai-credentials-manager.tsx',
  'config/app.config.js',
  'lib/ai/openrouter-client.ts',
  'lib/ai/providers/google-provider.ts',
  'lib/ai/providers/openrouter-provider.ts',
  'lib/ai/task-routing.ts',
  'lib/services/ai/video/llm-routing.ts',
  'scripts/ai/delegate.mjs',
];

// Lines that price usage (a cost table row) send nothing.
const COST_ROW = /^\s*'[^']+':\s*\{\s*prompt:/;

describe('retired model IDs', () => {
  it.each(MODEL_FILES)('%s sends no retired or non-existent model ID', (file) => {
    const found = readFileSync(join(process.cwd(), file), 'utf8')
      .split('\n')
      .filter((line) => !COST_ROW.test(line))
      .flatMap((line) => RETIRED.map((re) => line.match(re)?.[0]).filter(Boolean));
    expect(found).toEqual([]);
  });
});
