/**
 * Only the listed files may read a platform AI key or name an AI text
 * endpoint. Anything else must use getAIProvider() / completePlatformText(),
 * or it stops working whenever the platform's provider changes (SYN-1448: ten
 * features needed an OpenRouter key that production does not have).
 *
 * Adding a file here is a decision, not a fix for a red test.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const PATTERN =
  /process\.env\.(OPENAI_API_KEY|OPENROUTER_API_KEY|ANTHROPIC_API_KEY|GOOGLE_AI_API_KEY)|openrouter\.ai\/api|api\.openai\.com|api\.anthropic\.com|new OpenAI\(|new Anthropic\(/;

const ALLOWED = new Set([
  // Owners of the choice and the calls
  'lib/ai/platform-keys.ts',
  'lib/ai/providers/anthropic-provider.ts',
  'lib/ai/providers/google-provider.ts',
  'lib/ai/providers/openai-provider.ts',
  'lib/ai/providers/openrouter-provider.ts',
  'app/api/health/ai/route.ts',
  // Checks or reports keys; writes no content
  'app/api/api-keys/status/route.ts',
  'app/api/onboarding/validate-key/route.ts',
  'lib/encryption/api-key-validator.ts',
  'lib/auto-research/health.ts',
  // Claude only already
  'lib/ai/content-evaluator.ts',
  'lib/ai/content-planner.ts',
  'lib/auto-research/orchestrator.ts',
  'lib/authority/source-connectors/claude-web-search.ts',
  'lib/queue/workers/autonomous-task-worker.ts',
  'lib/videos/generateCaseStudyScript.ts',
  // Not text writing: images, embeddings
  'lib/ai/embedding-service.ts',
  'lib/services/ai/image-generation.ts',
  // The public demo keeps its own list of fallbacks
  'app/api/demo/caption/route.ts',
  // A client's own key (SYN-1237)
  'lib/services/client-branded-content.ts',
  // Old client, no longer used by any feature
  'lib/ai/openrouter-client.ts',
  // MiniMax, a separate vendor with its own key and credit guard
  'lib/minimax/client.ts',
  // Mentioned in a comment only
  'lib/ai/model-registry.ts',
  'lib/resilience/circuit-breaker.ts',
]);

function sources(dir: string): string[] {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap(entry => {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sources(rel);
      return /\.tsx?$/.test(entry.name) && !/\.test\.|\/__tests__\//.test(rel)
        ? [rel]
        : [];
    });
}

const offenders = (read: (file: string) => string) =>
  [...sources('app'), ...sources('lib')].filter(
    file => !ALLOWED.has(file) && PATTERN.test(read(file))
  );
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('one owner for the platform AI account', () => {
  it('no other file reads a platform AI key or calls a vendor directly', () => {
    expect(offenders(read)).toEqual([]);
  });

  it('control: a planted direct call is found', () => {
    const planted = 'lib/pr/ai-generator.ts';
    expect(
      offenders(file =>
        file === planted ? 'process.env.OPENROUTER_API_KEY' : read(file)
      )
    ).toEqual([planted]);
  });

  it('every allowed file still exists and still needs its entry', () => {
    expect([...ALLOWED].filter(file => !PATTERN.test(read(file)))).toEqual([]);
  });
});
