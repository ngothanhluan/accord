// The closing line of the pull request body of a GitHub Issues ticket (D-11, D-15): `accord pr` appends `Fixes <repo>#<n>` or `Refs <repo>#<n>` as the last line of the body file, whatever built the body.
// Real git in tmp sandboxes; `accord pr` never calls `gh`, so nothing here reaches a network.
import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, makeLaneRepo, run } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const GITHUB_CONFIG = CONFIG.replace('  adapter: none', '  adapter: github-issues\n  repo: o/r');
const TRACKED = (issue: string): string[] => [`tracker: { github-issues: "${issue}" }`];

/** A sandbox with T-1 linked to issue 7 of o/r. `extra` adds or replaces files. */
function sandbox(extra: Record<string, string> = {}, frontmatter: string[] = TRACKED('7')): string {
  const repo = makeLaneRepo({ 'accord/config.yml': GITHUB_CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter }), ...extra });
  dirs.push(repo);
  commitAll(repo);
  return repo;
}

const lastLine = (text: string): string => text.trimEnd().split('\n').pop() ?? '';

it('risk:regression accord pr of an unsliced GitHub Issues ticket writes a body whose last line is Fixes o/r#7 (D-11)', async () => {
  const repo = sandbox({ '.github/pull_request_template.md': ['## Description', '', '## Acceptance criteria', ''].join('\n') });
  const r = await run(['pr', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const file = /^body-file: (.+)$/m.exec(r.out)?.[1] ?? '';
  expect(file).not.toBe('');
  const body = readFileSync(file, 'utf8');
  expect(lastLine(body)).toBe('Fixes o/r#7');
  expect(body.endsWith('\n\nFixes o/r#7\n')).toBe(true);
  expect(body.split('\n').filter((l) => l === 'Fixes o/r#7')).toHaveLength(1);
  expect(r.err).not.toContain('warning: tracker');
}, 120_000);
