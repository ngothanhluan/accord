// A lens checklist reaches the review package with every control character but newline replaced, and cut at 20000 characters with one line that says how much was left out.
// The setup is lens-package.test.ts's: a lane M ticket, a lens file on the default branch, `accord review-package <id>`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, laneTicket, PLAN, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A repository whose default branch holds the lens `db` with `body`, and a lane M branch that changes src/db/x.ts. Returns the repository. */
function repoWith(body: string): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned('0.28.1'),
    'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'M' }),
    'src/run.ts': 'export const one = 1;\n',
    'accord/lenses/db.md': `---\npaths: [src/db/]\non_finding: warn\n---\n\n${body}\n`,
  });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/db/x.ts': 'export const q = 1;\n' });
  commitMsg(repo, 'plan and code');
  return repo;
}

/** The text of `## Team lenses` up to the next `## ` heading. */
const section = (out: string): string => {
  const at = out.indexOf('## Team lenses');
  const next = out.indexOf('\n## ', at + 1);
  return out.slice(at, next < 0 ? undefined : next).trimEnd();
};

it('risk:security a lens checklist holding ESC, a carriage return and a NUL reaches the package with none of them and its words kept (11 IN-03)', async () => {
  const repo = repoWith('- Red \u001b[31malert\u001b[0m stays\n- split\rhere\n- nul\u0000byte\n\t- indented');
  const r = await run(['review-package', 'T-1', '--out', 'package-1.md'], repo);
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  const lens = section(readFileSync(join(repo, '.accord-reports', 'T-1', 'package-1.md'), 'utf8'));
  // eslint-disable-next-line no-control-regex -- the point of the test is that no control character but newline is left
  expect(lens).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
  for (const word of ['Red', 'alert', 'stays', 'split', 'here', 'nul', 'byte', '    - indented']) expect(lens, word).toContain(word);
}, 120_000);

it('risk:regression a 25000-character checklist is cut at 20000 characters and ends with the line that says how much was left out; a short one prints as before (11 IN-03)', async () => {
  const body = '- ' + 'a'.repeat(24_998);
  const repo = repoWith(body);
  const r = await run(['review-package', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const lens = section(r.out);
  expect(lens).toContain('a'.repeat(19_998));
  expect(lens).not.toContain('a'.repeat(19_999));
  const lines = lens.split('\n');
  expect(lines.at(-1)).toBe('(cut: a lens checklist is capped at 20000 characters; the last 5000 characters of this one are left out)');
  expect(lines.filter((l) => l.startsWith('(cut:'))).toHaveLength(1);

  const short = await run(['review-package', 'T-1'], repoWith('- Every query uses parameters.'));
  expect(section(short.out)).toBe('## Team lenses\n\n### Lens db\non_finding: warn; paths: src/db/; dispatch accord-reviewer with lens db\n\n- Every query uses parameters.');
}, 180_000);
