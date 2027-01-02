// What accord writes to GitHub. The new writes stand in one module with a fixed list of endpoints, and no other file may send one: a `gh api` call with a method, one with a field for a REST path (which `gh` sends as a
// POST) and a GraphQL change are each found by reading the sources, as spawn-surface.test.ts does. The older writes through `gh pr` are listed here too, so a new one changes this file in the same commit.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { GH_WRITES } from '../src/load/gh-write.js';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const HOME = 'load/gh-write.ts';

/** Whole-line comments are blanked, so that a sentence about a call is no call and line numbers stay. */
const code = (text: string): string =>
  text
    .split('\n')
    .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? '' : line))
    .join('\n');

const sources = (): [string, string][] =>
  readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.ts'))
    .map((d) => join(d.parentPath, d.name))
    .map((file) => [relative(srcDir, file).split(sep).join('/'), code(readFileSync(file, 'utf8'))]);

/** The text of the array literal that holds position `at`, '' when it stands in none. */
function arrayAround(text: string, at: number): string {
  let depth = 0;
  let open = -1;
  for (let i = at; i >= 0; i--) {
    if (text[i] === ']') depth++;
    else if (text[i] === '[' && depth-- === 0) {
      open = i;
      break;
    }
  }
  if (open < 0) return '';
  depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']' && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

const METHOD = /['"`](?:--method|-X)(?:=[A-Za-z]*)?['"`]|['"`]-X[A-Z]+['"`]/;
const FIELD = /['"`](?:-f|-F|--field|--raw-field|--input)(?:=[^'"`]*)?['"`]/;

/** What of one file's code writes to GitHub through `gh api`: `method`, `field` and `mutation`, each at most once. */
function apiWrites(text: string): string[] {
  const found = new Set<string>();
  const calls = [...text.matchAll(/['"]api['"]/g)];
  if (calls.length > 0 && METHOD.test(text)) found.add('method');
  for (const call of calls) {
    const array = arrayAround(text, call.index);
    if (FIELD.test(array) && !/^\[\s*['"]api['"]\s*,\s*['"]graphql['"]/.test(array)) found.add('field');
  }
  if (/\bmutation\b/.test(text)) found.add('mutation');
  return [...found];
}

const WRITE_VERBS = 'edit|create|ready|merge|close|reopen|comment|review|delete|lock|unlock|rename|set|fork|enable|disable|rerun|cancel|upload|remove|add';
const GH_VERB = new RegExp(String.raw`\[\s*'(pr|issue|release|label|repo|secret|variable|workflow|run|gist|ruleset)',\s*'(${WRITE_VERBS})'`, 'g');

it('risk:security the new writes are these four endpoints and one change, and no other', () => {
  expect(GH_WRITES.map((w) => `${w.method} ${w.path.source}`)).toEqual([
    'POST ^repos\\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\\/[A-Za-z0-9._-]{1,100}\\/pulls\\/[1-9][0-9]{0,8}\\/comments\\/[1-9][0-9]{0,19}\\/replies$',
    'POST ^repos\\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\\/[A-Za-z0-9._-]{1,100}\\/issues\\/[1-9][0-9]{0,8}\\/comments$',
    'POST ^repos\\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\\/[A-Za-z0-9._-]{1,100}\\/pulls\\/[1-9][0-9]{0,8}\\/reviews$',
    'POST ^repos\\/[A-Za-z0-9][A-Za-z0-9_-]{0,38}\\/[A-Za-z0-9._-]{1,100}\\/pulls\\/[1-9][0-9]{0,8}\\/copilot-code-review$',
    'mutation ^resolveReviewThread$',
  ]);
});

it('risk:security a review gh-write.ts posts is a comment and nothing else', () => {
  const text = sources().find(([rel]) => rel === HOME)?.[1] ?? '';
  expect([...text.matchAll(/event=(\w*)/g)].map((m) => m[1])).toEqual(['COMMENT']);
});

it('risk:security the one change gh-write.ts makes through GraphQL is the resolve of a review thread', () => {
  const text = sources().find(([rel]) => rel === HOME)?.[1] ?? '';
  expect([...text.matchAll(/\bmutation\b\s*(?:\([^)]*\))?\s*\{\s*(\w+)/g)].map((m) => m[1])).toEqual(['resolveReviewThread']);
});

it('risk:security no source file but gh-write.ts sends a write through gh api', () => {
  const files = sources();
  // a scan that reads nothing would pass for free
  expect(files.length).toBeGreaterThan(50);
  expect(files.flatMap(([rel, text]) => (rel === HOME ? [] : apiWrites(text).map((what) => `${rel}: ${what}`)))).toEqual([]);
  // the module itself is seen to write, so the scan looks at the right thing
  expect(apiWrites(files.find(([rel]) => rel === HOME)?.[1] ?? '')).toEqual(['method', 'field', 'mutation']);
});

it('risk:security the guard sees a method, a field for a REST path and a change through GraphQL', () => {
  expect(apiWrites("ghRun(root, ['api', 'repos/o/r/issues/1/comments', '--method', 'POST'], env)")).toEqual(['method']);
  expect(apiWrites("const args = ['api', path]; args.push('-X', 'DELETE');")).toEqual(['method']);
  expect(apiWrites('gh([\'api\', `repos/${repo}/issues/1/comments`, \'-f\', \'body=x\'])')).toEqual(['field']);
  expect(apiWrites("ghRun(root, ['api', path, '--input', file], env)")).toEqual(['field']);
  expect(apiWrites("const q = 'mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { id } } }';")).toEqual(['mutation']);
  expect(apiWrites("gh(['api', 'graphql', '-f', `query=${QUERY}`])")).toEqual([]);
  expect(apiWrites("git(root, ['merge', '-X', 'theirs'])")).toEqual([]);
});

it('risk:security the older writes are the ones of a pull request body, base and state, and the upgrade pull request', () => {
  const older = sources().flatMap(([rel, text]) => [...text.matchAll(GH_VERB)].map((m) => `${rel}: ${m[1]} ${m[2]}`));
  expect([...new Set(older)].sort()).toEqual(['commands/pr-body-sync.ts: pr edit', 'commands/pr-wait.ts: pr edit', 'commands/pr.ts: pr ready', 'commands/upgrade.ts: pr create']);
});
