// GitHub #523 (item 3): `accord pr <id>` withholds the title and body-file lines while the body holds sentences the session wrote that no judge has checked against the code. `--check` writes the claims file,
// `--checked <reply>` records the check against the claims hash. Real git in tmp sandboxes; `gh` is never spawned. The running release is mocked as 0.34.0, the cut-off of the check.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const TEMPLATE = '.github/pull_request_template.md';
const bodyFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.md');
const claimsFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.claims.md');
const checkFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.check');
const body = (repo: string): string => readFileSync(bodyFile(repo), 'utf8');

/** A lane M ticket T-1 on `t/T-1` cut from a default branch (`origin/main`); the template holds one section accord cannot fill. */
function branch(template = ['## Description', '', '## Rollout notes', ''].join('\n'), extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, ...(template === '' ? {} : { [TEMPLATE]: template }), ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

/** The session's edit: `text` under the `## Rollout notes` heading of the body file. */
function write(repo: string, text: string): string {
  const edited = body(repo).replace('## Rollout notes\n', `## Rollout notes\n${text}\n`);
  writeFileSync(bodyFile(repo), edited);
  return edited;
}

/** A judge reply file in the repository's git directory; its path. */
function reply(repo: string, text: string): string {
  const file = join(repo, '.git', 'judge-reply.md');
  writeFileSync(file, text);
  return file;
}

it('risk:regression accord pr withholds title and body-file while a section is left to the session, --check lists the sentences, --checked with every claim holding records the check and prints them', async () => {
  const repo = branch();
  const first = await run(['pr', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toContain('remaining: Rollout notes\n');
  expect(first.out).toContain('check: write the remaining sections, then run accord pr T-1 --check\n');
  expect(first.out).not.toContain('title:');
  expect(first.out).not.toContain('body-file:');
  expect(existsSync(bodyFile(repo))).toBe(true);

  const edited = write(repo, 'The writer quotes commas.');
  const checked = await run(['pr', 'T-1', '--check'], repo);
  expect(checked.code, checked.out + checked.err).toBe(0);
  expect(checked.out).toMatch(/^claims: .*\/\.git\/accord-pr-T-1\.claims\.md$/m);
  expect(checked.out).toMatch(/^hash: [0-9a-f]{16}$/m);
  expect(readFileSync(claimsFile(repo), 'utf8')).toContain('1. The writer quotes commas.');

  const file = reply(repo, 'item 1: code — holds — the writer quotes commas — evidence: src/a.ts:3\n');
  const done = await run(['pr', 'T-1', '--checked', file], repo);
  expect(done.code, done.out + done.err).toBe(0);
  expect(done.out).toMatch(/^check: recorded [0-9a-f]{16} at [0-9a-f]{40}$/m);
  expect(done.out).toContain('title: T-1: Export\n');
  expect(done.out).toMatch(/^body-file: .*\/\.git\/accord-pr-T-1\.md$/m);
  expect(existsSync(checkFile(repo))).toBe(true);
  expect(body(repo)).toBe(edited);
}, 180_000);
