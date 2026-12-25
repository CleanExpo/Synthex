const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const repoRoot = join(__dirname, '../../..');
const scriptPath = join(repoRoot, 'scripts/verify-vercel-production-env.js');
const fixturePath = join(repoRoot, 'tests/fixtures/vercel-env-list.json');

describe('verify-vercel-production-env', () => {
  it('does not pass --project as a vercel env ls positional argument', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { buildVercelArgs } from ${JSON.stringify(pathToFileURL(scriptPath).href)}; console.log(JSON.stringify(buildVercelArgs({ target: 'production', scope: 'unite-group', project: 'synthex' })));`,
      ],
      { encoding: 'utf8', cwd: repoRoot }
    );

    const args = JSON.parse(output);

    expect(args).toEqual([
      'env',
      'ls',
      '--scope',
      'unite-group',
      '--non-interactive',
      '--format',
      'json',
    ]);
    expect(args).not.toContain('synthex');
  });

  const AI_KEYS = [
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'OPENROUTER_API_KEY',
    'GOOGLE_AI_API_KEY',
  ];
  /** Exit code of the check, with the fixture's AI keys swapped for `names`. */
  const exitWith = names => {
    const dir = mkdtempSync(join(tmpdir(), 'env-check-'));
    const file = join(dir, 'env.json');
    const { envs } = JSON.parse(readFileSync(fixturePath, 'utf8'));
    const kept = envs.filter(e => !AI_KEYS.includes(e.key));
    const added = names.map(key => ({ key, target: ['production'] }));
    writeFileSync(file, JSON.stringify({ envs: [...kept, ...added] }));
    try {
      return spawnSync(process.execPath, [scriptPath, '--json-file', file])
        .status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('fails with no AI provider and passes with any one of them', () => {
    expect(exitWith([])).toBe(1);
    for (const key of AI_KEYS) expect(exitWith([key])).toBe(0);
  });

  it('reports target counts and required production envs from a fixture without secrets', () => {
    const output = execFileSync(
      process.execPath,
      [scriptPath, '--json-file', fixturePath, '--target', 'production'],
      { encoding: 'utf8', cwd: repoRoot }
    );

    expect(output).toContain('Observed env names for target: 26');
    expect(output).toContain(
      'Target counts: production=26, preview=12, development=5'
    );
    expect(output).toContain('Required: 14/14 present');
    expect(output).toContain('PASS MARKETING_LEADS_ORG_ID');
    expect(output).toContain('Secret values were not requested or printed.');
    expect(output).not.toContain('postgresql://');
    expect(output).not.toContain('sk_');
  });
});
