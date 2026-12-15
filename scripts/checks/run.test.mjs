import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEnvVars, checkFile, checkTrackedFile, isTestFile } from './run.mjs';

const rules = (path, text) => checkFile(path, text).map((f) => f.rule);

test('flags filler phrases in any file', () => {
  assert.deepEqual(rules('README.md', 'Honestly, it works.'), ['phrases']);
  assert.deepEqual(rules('docs/a.md', 'To be honest, the plan changed.'), ['phrases']);
  assert.deepEqual(rules('README.md', 'Honest about limits.'), []);
});

test('flags unsupported compliance claims', () => {
  assert.deepEqual(rules('apps/www/src/pages/x.astro', 'We are SOC 2 ready'), ['claims']);
  assert.deepEqual(rules('README.md', 'Guaranteed compliant'), ['claims']);
  assert.deepEqual(rules('README.md', 'Trusted by leading fintechs'), ['claims']);
  assert.deepEqual(rules('README.md', 'OpenKYC holds no certifications today.'), []);
});

test('allows forbidden claims only in the file that lists them as examples', () => {
  assert.deepEqual(rules('apps/www/src/content/brand.ts', "dont: 'Guaranteed compliant.'"), []);
  assert.deepEqual(rules('apps/www/src/content/other.ts', "dont: 'Guaranteed compliant.'"), ['claims']);
});

test('flags project domains the project does not own', () => {
  assert.deepEqual(rules('README.md', 'See https://openkyc.com/docs'), ['domains']);
  assert.deepEqual(rules('README.md', 'Not us: https://openkyc.org'), ['domains']);
  assert.deepEqual(rules('README.md', 'See https://openkyc.dev/kyb'), []);
  assert.deepEqual(rules('README.md', 'https://github.com/chrisedington/openkyc.git'), []);
});

test('flags email addresses except reserved examples', () => {
  assert.deepEqual(rules('README.md', 'Write to someone@company.io'), ['emails']);
  assert.deepEqual(rules('CODE_OF_CONDUCT.md', 'Email conduct@openkyc.dev'), []);
  assert.deepEqual(rules('README.md', 'Use name@example.com'), []);
  assert.deepEqual(rules('README.md', 'git@github.com:org/repo.git'), []);
  assert.deepEqual(rules('README.md', 'import x from "@astrojs/sitemap"'), []);
});

test('flags request-derived URLs in code only', () => {
  assert.deepEqual(rules('apps/web/app/route.ts', 'const origin = req.nextUrl.origin;'), ['request-urls']);
  assert.deepEqual(rules('apps/web/app/route.ts', "const u = new URL('/cb', req.url);"), ['request-urls']);
  assert.deepEqual(rules('apps/web/app/route.ts', "headers.get('host')"), ['request-urls']);
  assert.deepEqual(rules('apps/www/src/layouts/Base.astro', 'new URL(Astro.url.pathname, Astro.site)'), []);
  assert.deepEqual(rules('docs/architecture.md', 'never use nextUrl.origin'), []);
});

test('flags concurrent queries on one transaction', () => {
  assert.deepEqual(rules('apps/web/server/x.ts', 'await Promise.all([\n    tx.select().from(a),\n  ]);'), [
    'tx-concurrency',
  ]);
  assert.deepEqual(
    rules('apps/web/server/x.ts', 'await Promise.all([\n  newest(tx, id),\n  waiting(tx, id),\n]);'),
    ['tx-concurrency'],
  );
  assert.deepEqual(rules('apps/web/server/x.ts', 'await Promise.all([read(a), load(b, tx)]);'), [
    'tx-concurrency',
  ]);
  assert.deepEqual(
    rules('apps/web/server/x.ts', 'await Promise.all([faceEmbedding(a), faceEmbedding(b)]);'),
    [],
  );
  assert.deepEqual(rules('apps/web/server/x.ts', 'await Promise.all([fetchTx(a), txCount(b)]);'), []);
});

test('flags values the console imports from the server entry of core', () => {
  const file = 'apps/web/src/components/Row.tsx';
  assert.deepEqual(rules(file, "import { FINAL_CASE_STATES, type X } from '@openkyc/core';"), [
    'console-core-entry',
  ]);
  assert.deepEqual(rules(file, "import {\n  A,\n  type B,\n} from '@openkyc/core';"), ['console-core-entry']);
  assert.deepEqual(rules(file, "import type { X } from '@openkyc/core';\nimport { A } from './a.ts';"), []);
  assert.deepEqual(rules(file, "import { A } from '@openkyc/core/browser';"), []);
  assert.deepEqual(rules('apps/web/server/x.ts', "import { A } from '@openkyc/core';"), []);
});

test('flags console text in greys too faint to read, not disabled controls', () => {
  const file = 'apps/web/src/components/Row.tsx';
  assert.deepEqual(rules(file, '<span className="text-[12px] text-ink-400">'), ['faint-text']);
  assert.deepEqual(rules(file, "const field = 'border placeholder:text-ink-300';"), ['faint-text']);
  assert.deepEqual(rules(file, '<a className="text-ink-700 hover:text-ink-400">'), ['faint-text']);
  assert.deepEqual(rules(file, '<span className="sm:text-ink-300">'), ['faint-text']);
  assert.deepEqual(rules(file, '<span className="group-hover:text-ink-400">'), ['faint-text']);
  assert.deepEqual(rules(file, '<span className="text-ink-500 disabled:text-ink-400">'), []);
  assert.deepEqual(rules(file, '<button className="enabled:text-ink-700 group-disabled:text-ink-400">'), []);
  assert.deepEqual(rules(file, '<div className="border-ink-300 bg-ink-400">'), []);
  assert.deepEqual(rules('apps/www/src/pages/a.astro', '<span class="text-ink-400">'), []);
});

test('flags code files over 500 lines, not documents', () => {
  const long = 'x\n'.repeat(501);
  assert.deepEqual(rules('apps/www/src/pages/big.astro', long), ['file-length']);
  assert.deepEqual(rules('docs/long.md', long), []);
});

test('refuses model weights and large binaries in git', () => {
  const tracked = (path, bytes) => checkTrackedFile(path, bytes).map((f) => f.rule);
  assert.deepEqual(tracked('packages/vision/models/sface.onnx', 40_000), ['model-files']);
  assert.deepEqual(tracked('data/eng.traineddata', 10), ['model-files']);
  assert.deepEqual(tracked('apps/www/public/hero.png', 2_500_000), ['large-files']);
  assert.deepEqual(tracked('packages/vision/test/fixtures/person-a-portrait.jpg', 31_000), []);
});

test('flags environment variables nothing reads', () => {
  const compose = [
    'x-app-env: &app-env',
    '  APP_URL: ${APP_URL:?Set APP_URL}',
    '  OLD_KEY: ${OLD_KEY:-}',
    '',
    'services:',
    '  postgres:',
    '    environment:',
    '      POSTGRES_DB: ${POSTGRES_DB:-openkyc}',
  ].join('\n');
  const code = "const url = env['APP_URL'];\n// OLD_KEY and FORGOTTEN are only mentioned here.";
  const found = checkEnvVars({
    compose,
    envExample: 'APP_URL=\nOLD_KEY=\nPOSTGRES_DB=openkyc\n# FORGOTTEN=\n',
    code,
  }).map((f) => f.match);
  assert.deepEqual(found, ['docker-compose.yml passes OLD_KEY', '.env.example lists FORGOTTEN']);
});

test('counts no test as reading a variable', () => {
  assert.equal(isTestFile('packages/adapters/test/model-endpoints.test.ts'), true);
  assert.equal(isTestFile('apps/web/server/providers.test.ts'), true);
  assert.equal(isTestFile('packages/db/src/testing.ts'), false);
  assert.equal(isTestFile('apps/web/server/routes-config.ts'), false);
});
