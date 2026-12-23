// A review round records the tip of every other repository it covered, beside its own head: `accord review-package` writes `.accord-reports/<id>/repo-tips.txt` (the head it was built at, then one
// `repo <name> slice <n> <sha>` line per sibling range it printed), and `accord record round` copies those lines into the round as `Repository tip:` lines only when the file was built at the head the round
// records. The round heading is not touched. Real git in two sibling clones.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { builtInTools, ONE_TOOLS_TASK, plannedTools } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes } from './helpers/repos.js';

useRepoSandboxes();

const TIPS = '.accord-reports/ST-9/repo-tips.txt';
const REVIEW = 'accord/tickets/ST-9/review.md';

/** The reply of a reviewer that found nothing, written where `accord record round` reads it. */
const reply = (svc: string): void => writeFileSync(join(svc, 'reply.md'), 'No findings\n');

it('risk:regression review-package writes repo-tips.txt with its own head and the tip of the tools slice it printed', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK);
  const tip = await builtInTools(r);
  const head = r.git(r.svc, 'rev-parse', 'HEAD').trim();

  const pkg = await run(['review-package', 'ST-9'], r.svc);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  expect(pkg.out).toContain(`...${tip.slice(0, 12)} (slice 1`);
  expect(existsSync(join(r.svc, TIPS))).toBe(true);
  expect(readFileSync(join(r.svc, TIPS), 'utf8')).toBe(`head: ${head}\nrepo tools slice 1 ${tip}\n`);
}, 120_000);

it('risk:regression record round at the same head writes the Repository tip line in the round body and leaves the heading as it was', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK);
  const tip = await builtInTools(r);
  const head = r.git(r.svc, 'rev-parse', 'HEAD').trim();
  expect((await run(['review-package', 'ST-9'], r.svc)).code).toBe(0);

  reply(r.svc);
  const rec = await run(['record', 'round', 'ST-9', 'reply.md'], r.svc);
  expect(rec.code, rec.out + rec.err).toBe(0);
  const lines = readFileSync(join(r.svc, REVIEW), 'utf8').split('\n');
  const at = lines.indexOf(`## Round 1 head ${head.slice(0, 12)}`);
  expect(at, lines.join('\n')).toBeGreaterThan(-1);
  const body = lines.slice(at + 1);
  expect(body).toContain(`Repository tip: tools slice 1 ${tip}`);
  // the tip line sits after the heading and before the round's findings line
  expect(body.indexOf(`Repository tip: tools slice 1 ${tip}`)).toBeLessThan(body.indexOf('No findings'));
  expect(lines.filter((l) => l.startsWith('## ')).every((l) => /^## Round [0-9]+ head [0-9a-f]{12}$/.test(l))).toBe(true);
}, 120_000);

it('risk:regression a repo-tips.txt built at another head is ignored: the round gets no tip line and the note says why', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK);
  await builtInTools(r);
  expect((await run(['review-package', 'ST-9'], r.svc)).code).toBe(0);
  // a later commit here: the package no longer describes the head the round is recorded at
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  const later = commitAll(r.svc, 'a later change here');

  reply(r.svc);
  const rec = await run(['record', 'round', 'ST-9', 'reply.md'], r.svc);
  expect(rec.code, rec.out + rec.err).toBe(0);
  const text = readFileSync(join(r.svc, REVIEW), 'utf8');
  expect(text).toContain(`## Round 1 head ${later.slice(0, 12)}\n`);
  expect(text).not.toContain('Repository tip:');
  expect(rec.out).toContain('repo-tips.txt');
  expect(rec.out).toContain('head mismatch');
}, 120_000);

it('risk:regression a package built at a records-only commit vouches for a round recorded at the Head: it printed', async () => {
  const r = reposCopy();
  await plannedTools(r, ONE_TOOLS_TASK);
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  const code = commitAll(r.svc, 'the code under review');
  const tip = await builtInTools(r);
  // what build.md has the session do before the review: the ledger is committed after the code
  writeFiles(r.svc, { 'accord/tickets/ST-9/notes.md': 'task 1 done\n' });
  const ledger = commitAll(r.svc, 'ST-9 ledger');
  const pkg = await run(['review-package', 'ST-9'], r.svc);
  expect(pkg.code, pkg.out + pkg.err).toBe(0);
  const printed = /^Head: ([0-9a-f]{40})$/m.exec(pkg.out)?.[1];
  expect(printed).toBe(code);
  expect(printed).not.toBe(ledger);

  reply(r.svc);
  const rec = await run(['record', 'round', 'ST-9', 'reply.md', '--head', code], r.svc);
  expect(rec.code, rec.out + rec.err).toBe(0);
  expect(rec.out).not.toContain('head mismatch');
  const text = readFileSync(join(r.svc, REVIEW), 'utf8');
  expect(text).toContain(`## Round 1 head ${code.slice(0, 12)}\n`);
  expect(text).toContain(`Repository tip: tools slice 1 ${tip}\n`);
}, 120_000);
