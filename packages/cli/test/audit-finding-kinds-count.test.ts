// The `finding-kinds` fact of `accord audit` names what its first count counts: the done tickets with a version 2 review record that holds a Must or Should finding, and no other.
import { afterEach, expect, it } from 'vitest';
import { FINDING_KIND_FROM } from '@accord-dev/accord-core';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { v2Review } from '../../../test/helpers/review-v2.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const finding = (severity: 'Must' | 'Should' | 'Nice', n: number, kind: string): string => `${severity} ${n}: a query is built from a string — src/db/x.ts:3 — open — rests on: ac-1 — kind: ${kind}`;

/** A finished lane M ticket claimed at the cut-off whose review record is `review`. */
function doneWith(files: Files, id: string, review: string): void {
  done(files, id, { frontmatter: [`ruleset: "${FINDING_KIND_FROM}"`, 'verified_commit: "abcdef1234567"'] });
  files[`accord/tickets/${id}/review.md`] = review;
}

it('risk:regression the finding-kinds fact counts only the done tickets with a version 2 review record holding a Must or Should, and its words say so (12 IN-02)', async () => {
  const files: Files = {};
  doneWith(files, 'D-1', '## Round 1 head abc1234\n\nNo findings\n\nverdict: converged\n');
  doneWith(files, 'D-2', v2Review([[{ lines: [finding('Nice', 1, 'quality:ordering')] }]], 'verdict: converged\n'));
  doneWith(files, 'D-3', v2Review([[{ lines: [finding('Should', 1, 'quality:bypass')] }]], 'verdict: converged\n'));
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitRun(repo, 'config', 'user.email', 'a@x.io');
  gitRun(repo, 'config', 'user.name', 'a');
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/product/conventions.md': '# Conventions\n\n<!-- One rule per line. -->\n', [P('ST-9')]: laneTicket('ST-9'), ...files });
  commitMsg(repo, 'add tickets', new Date(Date.now() - 3 * 24 * 3600 * 1000));
  const r = await run(['audit'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const fact = r.out.split('\n').find((l) => l.startsWith('fact: finding-kinds:'));
  expect(fact, r.out).toBeDefined();
  expect(fact).toContain('fact: finding-kinds: of 1 done tickets with a version 2 review record holding a Must or Should finding, 1 counted,');
});
