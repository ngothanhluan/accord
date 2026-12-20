// Two accepted limits of the review and record trust changes, shown as behaviour: an item of a done ticket that was never marked stays a `deferred-undecided` gap of `accord audit`
// (the ledger of a done ticket is not edited), and a text file with one NUL byte is exempt from coverage as binary with its content never shown in the package.
import { afterEach, expect, it } from 'vitest';
import { DEFERRED_MARK_FROM } from '@accord-dev/accord-core';
import { CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const LEDGER_TASKS = '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n\n';

/** A sandbox on branch main holding `files` beside the config, in one commit. */
function sandbox(files: Files): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', ...files });
  commitMsg(repo, 'add tickets', new Date(Date.now() - 3 * 24 * 3600 * 1000));
  return repo;
}

/** The text of one `## <heading>` section of a package, up to the next `## ` heading. */
const section = (pkg: string, heading: string): string[] => {
  const at = pkg.indexOf(`\n${heading}\n`);
  expect(at, heading).toBeGreaterThan(-1);
  const rest = pkg.slice(at + heading.length + 2);
  const end = rest.indexOf('\n## ');
  return (end < 0 ? rest : rest.slice(0, end)).split('\n').filter((l) => l !== '');
};

it('risk:regression an item of a done ticket that was never marked stays one deferred-undecided gap (20 IN-04)', async () => {
  const files: Files = {};
  done(files, 'D-1', { frontmatter: [`ruleset: "${DEFERRED_MARK_FROM}"`, 'verified_commit: "abcdef1234567"'] });
  files['accord/tickets/D-1/ledger.md'] = LEDGER_TASKS + '## Deferred\n- review 1.1: the lock is not released on a crash (Must)\n';
  const r = await run(['audit'], sandbox(files));
  const out = r.out + r.err;
  expect(r.code, out).toBe(0);
  const gaps = r.out.split('\n').filter((l) => l.startsWith('gap: deferred-undecided:'));
  expect(gaps, out).toHaveLength(1);
  expect(gaps[0], out).toContain('D-1 has an undecided Must item: review 1.1: the lock is not released on a crash (Must)');
});

it('risk:regression a text file with one NUL byte is exempt from coverage as binary and its content is not shown (20 IN-04)', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'README.md': 'base\n', 'notes.txt': 'one\n' });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/x');
  writeFiles(repo, { 'notes.txt': Buffer.from([0x61, 0x00, 0x62, 0x0a]).toString('latin1') });
  const head = commitMsg(repo, 'head');
  const res = await run(['diff-package', base, head], repo);
  expect(res.err).toBe('');
  expect(res.code).toBe(0);
  expect(section(res.out, '## Exempt from coverage')).toEqual(['exempt: 1 binary', '- notes.txt — binary']);
  expect(res.out.split('\n').filter((l) => l.includes('a\u0000'))).toEqual([]);
}, 120_000);
