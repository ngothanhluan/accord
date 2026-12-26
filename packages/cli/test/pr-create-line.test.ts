// `accord pr` prints the command that opens the pull request, as a `create:` line, for every kind of ticket: the draft flag by lane, the base of a later slice, head and base for a pull request from a backlog branch,
// and nothing while the body waits for its check. The line of a slice built in another repository is pinned in pr-repos.test.ts. Real git in tmp sandboxes; bash runs the printed line with a stub `gh`.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLine } from '@accord-dev/accord-core';
import { afterEach, expect, it } from 'vitest';
import { CONFIG, LANE_BODY, LANE_S_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';
import { quote } from '../src/commands/brief.js';
import { cleanup, commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

const BASH = process.env.ACCORD_BASH ?? 'bash';
let noBash = false;
try {
  execFileSync(BASH, ['-c', 'exit 0'], { stdio: 'ignore' });
} catch {
  noBash = true;
}

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A sandbox whose default branch (origin/main) holds the fixture commit; `extra` are its files beside T-1. */
function sandbox(extra: Record<string, string> = {}): { repo: string; base: string } {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  return { repo, base };
}

const createOf = (out: string): string[] => out.split('\n').filter((l) => l.startsWith('create: '));
const bodyPath = (out: string): string => /^body-file: (.+)$/m.exec(out)?.[1] ?? '';

/** `accord pr` of `args`, and the one line it has to print after `body-file:`, with `flags` before the title. */
async function expectLine(repo: string, args: string[], title: string, flags: string): Promise<void> {
  const r = await run(['pr', ...args], repo);
  expect(r.code, r.out + r.err).toBe(0);
  const file = bodyPath(r.out);
  expect(file, r.out).not.toBe('');
  const line = `create: gh pr create ${flags}--title "${title}" --body-file ${quote(file)}`;
  expect(createOf(r.out)).toEqual([line]);
  expect(r.out).toContain(`body-file: ${file}\n${line}\n`);
}

const S_AND_R = {
  'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
  'accord/tickets/R-1.md': laneTicket('R-1', { lane: 'R', body: '## Question\nWhich export format do teams use?\n\n## Timebox\n2 hours\n' }),
  'accord/tickets/L-1.md': laneTicket('L-1', { lane: 'L' }),
  'accord/tickets/P-1.md': laneTicket('P-1', { lane: 'P' }),
};

it.each(['T-1', 'L-1', 'P-1'])('risk:regression the pull request of %s, a lane M, L or P ticket, is created as a draft', async (id) => {
  const { repo } = sandbox(S_AND_R);
  await expectLine(repo, [id], `${id}: Export`, '--draft ');
}, 120_000);

it.each(['S-1', 'R-1'])('risk:regression the pull request of %s, a lane S or lane R ticket, is created ready', async (id) => {
  const { repo } = sandbox(S_AND_R);
  await expectLine(repo, [id], `${id}: Export`, '');
}, 120_000);

const BODY_3 = LANE_BODY.replace('    Then the cell is quoted\n```', ['    Then the cell is quoted', '', '  @ac-3 @test:export#third', '  Scenario: a third thing', '    Given a report', '    When the owner exports it', '    Then a third thing happens', '```'].join('\n'));
const SLICED = PLAN + ['## Task 3: Third', 'covers: @ac-3', 'files: src/export.ts', 'verify: export#third (@ac-3)', 'after: 2', 'Do the third thing.', '', '## Slice 1: Writer', 'tasks: 1', 'covers: @ac-1', '', '## Slice 2: Escaping', 'tasks: 2', 'covers: @ac-2', '', '## Slice 3: Third', 'tasks: 3', 'covers: @ac-3', ''].join('\n');

it('risk:regression a slice is a draft, slice 1 names no base, slice 2 the claim branch and slice 3 the branch of slice 2', async () => {
  const { repo } = sandbox({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY_3 }), 'accord/tickets/T-1/plan.md': SLICED });
  for (const [branch, file] of [['t/T-1', 'src/one.ts'], ['slice/T-1/2', 'src/two.ts'], ['slice/T-1/3', 'src/three.ts']]) {
    gitRun(repo, 'switch', '-q', '-c', branch);
    writeFiles(repo, { [file]: 'export const x = 1;\n', 'accord/tickets/T-1/ledger.md': ['## Rulings', ...['src/one.ts', 'src/two.ts', 'src/three.ts'].map((p) => `- Ruling: \`${p}\` a slice file — fixture — none`), ''].join('\n') });
    commitMsg(repo, `feat: ${file}`);
  }
  await expectLine(repo, ['T-1', '--slice', '1'], 'T-1: Export (slice 1 of 3)', '--draft ');
  await expectLine(repo, ['T-1', '--slice', '2'], 'T-1: Export (slice 2 of 3)', '--base t/T-1 --draft ');
  await expectLine(repo, ['T-1', '--slice', '3'], 'T-1: Export (slice 3 of 3)', '--base slice/T-1/2 --draft ');
}, 180_000);

const EPIC = ['---', 'id: "E-1"', 'title: "Reporting"', 'type: epic', 'status: draft', 'lane: L', 'ui: false', '---', '', '## Intent', 'Teams see every export in one place.', ''].join('\n');

it('risk:regression an epic and a queued draft read from a backlog branch name head and base and are created ready', async () => {
  const { repo, base } = sandbox();
  for (const [branch, id, text] of [['backlog/E-1-2026-11-20', 'E-1', EPIC], ['backlog/Q-1-2026-11-20', 'Q-1', laneTicket('Q-1', { frontmatter: ['status: draft'] })]]) {
    gitRun(repo, 'switch', '-q', '-c', branch, base);
    writeFiles(repo, { [`accord/tickets/${id}.md`]: text });
    commitMsg(repo, `backlog: queue ${id}`);
    gitRun(repo, 'switch', '-q', '-');
    expect(existsSync(join(repo, 'accord', 'tickets', `${id}.md`))).toBe(false);
  }
  await expectLine(repo, ['E-1'], 'E-1: Reporting', '--head backlog/E-1-2026-11-20 --base main ');
  await expectLine(repo, ['Q-1'], 'Q-1: Export', '--head backlog/Q-1-2026-11-20 --base main ');
}, 180_000);

const TEMPLATE = { '.github/pull_request_template.md': '## Description\n\n## Rollout notes\n' };

/** A sandbox on the claim branch with one commit of work, and a template that leaves one section to the session. */
function toCheck(extra: Record<string, string> = {}): string {
  const { repo } = sandbox({ ...TEMPLATE, ...extra });
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

it.each([['T-1', '--draft '], ['S-1', '']])('risk:regression %s: no create line while the body waits for its check, one with title: and body-file: once the check is recorded', async (id, draft) => {
  const repo = toCheck(id === 'S-1' ? { 'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }) } : {});
  const first = await run(['pr', id], repo);
  expect(first.code, first.out + first.err).toBe(0);
  expect(first.out).toContain('check: write the remaining sections');
  expect(createOf(first.out)).toEqual([]);

  const file = join(repo, '.git', `accord-pr-${id}.md`);
  writeFileSync(file, readFileSync(file, 'utf8').replace('## Rollout notes\n', '## Rollout notes\nThe writer quotes commas.\n'));
  const asked = await run(['pr', id, '--check'], repo);
  expect(asked.code, asked.out + asked.err).toBe(0);
  expect(createOf(asked.out)).toEqual([]);

  const claims = readFileSync(join(repo, '.git', `accord-pr-${id}.claims.md`), 'utf8');
  const answer = join(repo, '.git', 'judge-reply.md');
  writeFileSync(answer, [/^hash: .+$/m.exec(claims)?.[0], /^head: .+$/m.exec(claims)?.[0], 'item 1: code — holds — it does — evidence: src/export.ts:1', ''].join('\n'));
  const done = await run(['pr', id, '--checked', answer], repo);
  expect(done.code, done.out + done.err).toBe(0);
  const line = `create: gh pr create ${draft}--title "${id}: Export" --body-file ${quote(bodyPath(done.out))}`;
  expect(done.out).toContain(`body-file: ${bodyPath(done.out)}\n${line}\n`);
}, 180_000);

it('risk:regression a --check that finds no sentence to judge records the check and prints the create line with the other two', async () => {
  const repo = toCheck();
  expect((await run(['pr', 'T-1'], repo)).code).toBe(0);
  const r = await run(['pr', 'T-1', '--check'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(createOf(r.out)).toEqual([`create: gh pr create --draft --title "T-1: Export" --body-file ${quote(bodyPath(r.out))}`]);
}, 180_000);

/** What a stub `gh` receives when bash runs `line`: one entry per word. The line goes to bash on stdin, so no layer between them reads it as a command line. */
function ghWords(line: string): string[] {
  const script = `gh() { printf '%s\\0' "$@"; }\n${line.replace(/^create: /, '')}\n`;
  return execFileSync(BASH, ['-s'], { input: script, encoding: 'utf8' }).split('\0').slice(0, -1);
}

it.skipIf(noBash && process.platform === 'win32')('risk:security a body path and a title with a space, a dollar sign and a quote reach gh as one word each when bash runs the printed line', async () => {
  const { repo } = sandbox({ 'accord/tickets/T-1.md': laneTicket('T-1').replace('title: "Export"', 'title: "Don\'t stop & go; now!"') });
  const odd = mkdtempSync(join(tmpdir(), "accord o'brien $HOME "));
  dirs.push(odd);
  cpSync(repo, odd, { recursive: true });
  const r = await run(['pr', 'T-1'], odd);
  expect(r.code, r.out + r.err).toBe(0);
  const file = bodyPath(r.out);
  expect(file).toContain("accord o'brien $HOME ");
  expect(ghWords(createOf(r.out)[0])).toEqual(['pr', 'create', '--draft', '--title', "T-1: Don't stop & go; now!", '--body-file', file]);
}, 120_000);

it.skipIf(noBash && process.platform === 'win32')('risk:security branch names with a dollar sign, a quote or a semicolon reach gh as one word each', () => {
  const head = "slice/a$HOME/it's";
  const base = 'feat/x;echo${IFS}no&y';
  const line = createLine({ title: 'T', bodyFile: '/tmp/a b.md', draft: true, repo: 'acme/tools', head, base }, quote);
  expect(ghWords(line)).toEqual(['pr', 'create', '--repo', 'acme/tools', '--head', head, '--base', base, '--draft', '--title', 'T', '--body-file', '/tmp/a b.md']);
});
