// Repository checks a linter cannot express. Run with `pnpm checks`.
// Each rule names its fix. To add a rule, add it to RULES and a case to run.test.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.astro',
  '.git',
  '.claude',
  '.playwright-mcp',
  'public',
  'coverage',
  'test-results',
  'playwright-report',
]);
const TEXT_EXT = new Set(['.md', '.astro', '.ts', '.tsx', '.mjs', '.js', '.yml', '.yaml', '.txt']);
const CODE_EXT = new Set(['.astro', '.ts', '.tsx', '.mjs', '.js']);

// Files that are third-party text, or that hold the rules themselves.
const SKIP_FILES = new Set(['CODE_OF_CONDUCT.md', 'pnpm-lock.yaml']);
const SKIP_PREFIXES = ['scripts/checks/'];

// Per-rule exemptions, each with the reason it is allowed.
const ALLOW = {
  claims: {
    'apps/www/src/content/brand.ts': 'Lists the claims and words the brand forbids, as examples.',
  },
};

const MAX_CODE_LINES = 500;
const MAX_TRACKED_BYTES = 1_000_000;
const MODEL_EXT = new Set([
  '.onnx',
  '.pth',
  '.pt',
  '.safetensors',
  '.tflite',
  '.traineddata',
  '.bin',
  '.gguf',
]);

/** @typedef {{ rule: string, line: number, match: string, fix: string }} Finding */

/**
 * Line rules: each pattern is tested against every line of the files it applies to.
 * `whole` rules match across lines, against the file's full text (their patterns need the g flag).
 * @type {{ id: string, appliesTo: (path: string) => boolean, whole?: boolean, patterns: RegExp[], fix: string }[]}
 */
export const RULES = [
  {
    id: 'phrases',
    appliesTo: () => true,
    patterns: [
      /\bto be honest\b/i,
      /\blet me be honest\b/i,
      /\bhonestly\b/i,
      /\btruthfully\b/i,
      /\bthe (honest|real) read\b/i,
      /\bI want to be straight with you\b/i,
    ],
    fix: 'Delete the phrase and state the point directly.',
  },
  {
    id: 'claims',
    appliesTo: () => true,
    patterns: [
      /\bSOC ?2\b/i,
      /\bISO ?27001\b/i,
      /\b(fully|100%) compliant\b/i,
      /\bguarantee(s|d)?\b/i,
      /\b(bank|military)-grade\b/i,
      /\bcertified\b/i,
      /\btrusted by\b/i,
    ],
    fix: 'OpenKYC holds no certifications and makes no compliance promises. Describe what the software does instead.',
  },
  {
    id: 'domains',
    appliesTo: () => true,
    patterns: [/\bopenkyc\.(com|org|net|io|ai|cloud|app|co)\b/i],
    fix: "OpenKYC's domain is openkyc.dev. Other openkyc.* domains are not ours (openkyc.org is another project): do not link them.",
  },
  {
    id: 'emails',
    appliesTo: () => true,
    patterns: [
      /[A-Z0-9._%+-]+@(?!example\.(com|org|net)\b|openkyc\.dev\b|users\.noreply\.github\.com\b|github\.com\b)[A-Z0-9-]+(\.[A-Z0-9-]+)*\.[A-Z]{2,}\b/i,
    ],
    fix: 'Do not commit personal email addresses. Use name@example.com in examples and an @openkyc.dev role address for contacts.',
  },
  {
    id: 'request-urls',
    appliesTo: (path) => CODE_EXT.has(extname(path)),
    patterns: [
      /x-forwarded-host/i,
      /headers\.get\(\s*['"`]host['"`]\s*\)/i,
      /\bnextUrl\.origin\b/,
      /\bAstro\.url\.origin\b/,
      /new URL\([^)]*\b(req|request)\.url\b/,
    ],
    fix: 'Never build absolute URLs from the request. Use the configured base URL (siteUrl() or appUrl()).',
  },
  {
    id: 'tx-concurrency',
    appliesTo: (path) => CODE_EXT.has(extname(path)),
    whole: true,
    // `tx.` itself, or `tx` handed to a helper, anywhere in the array.
    patterns: [/Promise\.all\(\s*\[[^\]]*?(?:\btx\.|[(,]\s*tx\b)/g],
    fix: 'A transaction is one connection and runs one query at a time. Await its queries in turn.',
  },
  {
    id: 'console-core-entry',
    appliesTo: (path) => path.startsWith('apps/web/src/'),
    whole: true,
    patterns: [/import\s+(?!type\s)[^;]*?from\s+'@openkyc\/core'/g],
    fix: "The console runs in the browser: import values from '@openkyc/core/browser'. '@openkyc/core' is the server entry; `import type` from it is fine.",
  },
  {
    id: 'faint-text',
    appliesTo: (path) => path.startsWith('apps/web/src/'),
    // ink-400 and ink-300 measure under 3:1 on white, in any variant (hover:, sm:, placeholder:).
    // Only a disabled control is exempt from contrast, so a class with `disabled:` in it is not matched.
    patterns: [/(?<![\w:-])(?![\w:-]*disabled:)(?:[\w-]+:)*text-ink-(?:300|400)\b/],
    fix: 'Text in the console needs 4.5:1 contrast (WCAG AA): use text-ink-500 or darker. ink-300 and ink-400 are for borders and backgrounds.',
  },
];

/**
 * Check one file's text. Paths are relative to the repository root, with forward slashes.
 * @param {string} path
 * @param {string} text
 * @returns {Finding[]}
 */
export function checkFile(path, text) {
  /** @type {Finding[]} */
  const findings = [];
  const lines = text.split('\n');

  for (const rule of RULES) {
    if (!rule.appliesTo(path)) continue;
    if (ALLOW[/** @type {keyof typeof ALLOW} */ (rule.id)]?.[path]) continue;
    if (rule.whole) {
      for (const pattern of rule.patterns) {
        for (const m of text.matchAll(pattern)) {
          const line = text.slice(0, m.index).split('\n').length;
          findings.push({ rule: rule.id, line, match: m[0].replace(/\s+/g, ' '), fix: rule.fix });
        }
      }
      continue;
    }
    lines.forEach((line, i) => {
      for (const pattern of rule.patterns) {
        const m = line.match(pattern);
        if (m) findings.push({ rule: rule.id, line: i + 1, match: m[0], fix: rule.fix });
      }
    });
  }

  if (CODE_EXT.has(extname(path)) && lines.length > MAX_CODE_LINES) {
    findings.push({
      rule: 'file-length',
      line: lines.length,
      match: `${lines.length} lines`,
      fix: `Split the file into smaller modules or components (limit ${MAX_CODE_LINES} lines).`,
    });
  }
  return findings;
}

/**
 * Rules for files git tracks, whatever their type: model weights are fetched at build time from
 * pinned, hash-checked sources, and large binaries do not belong in a public source tree.
 * @param {string} path
 * @param {number} bytes
 * @returns {Finding[]}
 */
export function checkTrackedFile(path, bytes) {
  if (MODEL_EXT.has(extname(path))) {
    return [
      {
        rule: 'model-files',
        line: 0,
        match: path,
        fix: 'Remove it from git (git rm --cached). Pin it in packages/vision/models.json and fetch it with `pnpm models:fetch`.',
      },
    ];
  }
  if (bytes > MAX_TRACKED_BYTES) {
    return [
      {
        rule: 'large-files',
        line: 0,
        match: `${path} (${Math.round(bytes / 1024)} KB)`,
        fix: 'Shrink it below 1 MB, or fetch it at build time from a pinned, hash-checked source.',
      },
    ];
  }
  return [];
}

/** Tests and their fixtures, by name or folder. */
export const isTestFile = (/** @type {string} */ path) =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) || /(^|\/)(test|tests|e2e)\//.test(path);

/**
 * Environment variables must do something. Each key compose passes to the app containers (its
 * `x-app-env` block) is read by the code under apps/ or packages/, tests aside, and each variable .env.example
 * lists is read by that code or by compose. A variable nothing reads looks like a setting and is not.
 * @param {{ compose: string, envExample: string, code: string }} files
 * @returns {Finding[]}
 */
export function checkEnvVars({ compose, envExample, code }) {
  // Code reads a variable as env['NAME'] or env.NAME; compose as ${NAME}. A mention in prose is not a read.
  const reads = (/** @type {string} */ text, /** @type {string} */ name) =>
    new RegExp(`['"{.]${name}\\b`).test(text);
  /** @type {Finding[]} */
  const findings = [];
  const lines = compose.split('\n');
  const start = lines.findIndex((l) => l.startsWith('x-app-env:'));
  for (let i = start + 1; start >= 0 && i < lines.length && /^\s/.test(lines[i] ?? ''); i++) {
    const name = lines[i]?.match(/^\s+([A-Z][A-Z0-9_]*):/)?.[1];
    if (name && !reads(code, name)) {
      findings.push({
        rule: 'env-vars',
        line: i + 1,
        match: `docker-compose.yml passes ${name}`,
        fix: `Nothing under apps/ or packages/ reads ${name}: remove it from x-app-env and .env.example, or read it.`,
      });
    }
  }
  envExample.split('\n').forEach((line, i) => {
    const name = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=/)?.[1];
    if (name && !reads(code, name) && !reads(compose, name)) {
      findings.push({
        rule: 'env-vars',
        line: i + 1,
        match: `.env.example lists ${name}`,
        fix: `Neither the code nor docker-compose.yml reads ${name}: remove it, or read it.`,
      });
    }
  });
  return findings;
}

/**
 * List the repository's text files, relative to root.
 * @param {string} root
 * @returns {string[]}
 */
export function listFiles(root) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !TEXT_EXT.has(extname(entry.name))) continue;
      const rel = relative(root, join(dir, entry.name)).split(sep).join('/');
      if (SKIP_FILES.has(rel) || SKIP_PREFIXES.some((p) => rel.startsWith(p))) continue;
      out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

function main() {
  const files = listFiles(ROOT);
  let count = 0;
  for (const file of files) {
    for (const f of checkFile(file, readFileSync(join(ROOT, file), 'utf8'))) {
      count++;
      console.error(`${file}:${f.line}  [${f.rule}] "${f.match}"\n  fix: ${f.fix}`);
    }
  }
  // A test that sets a variable is not the app reading it.
  const code = files
    .filter((f) => /^(apps|packages)\//.test(f) && CODE_EXT.has(extname(f)) && !isTestFile(f))
    .map((f) => readFileSync(join(ROOT, f), 'utf8'))
    .join('\n');
  for (const f of checkEnvVars({
    compose: readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8'),
    envExample: readFileSync(join(ROOT, '.env.example'), 'utf8'),
    code,
  })) {
    count++;
    console.error(`${f.match}  [${f.rule}]\n  fix: ${f.fix}`);
  }
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  for (const file of tracked) {
    let bytes = 0;
    try {
      bytes = statSync(join(ROOT, file)).size;
    } catch {
      continue; // deleted in the working tree
    }
    for (const f of checkTrackedFile(file, bytes)) {
      count++;
      console.error(`${f.match}  [${f.rule}]\n  fix: ${f.fix}`);
    }
  }
  if (count > 0) {
    console.error(`\n${count} problem${count === 1 ? '' : 's'} in ${files.length} files.`);
    process.exit(1);
  }
  console.log(`checks: ${files.length} files, no problems.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
