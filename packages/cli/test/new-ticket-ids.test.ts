// ST-LN-50 D-05: `accord new ticket` assigns ids from a team pattern, or takes a tracker key, and lint reads
// the same convention. Every case runs in its own sandbox repository through runCli, as new-ticket.test.ts does.
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { cleanup, commitAll, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** An empty repository holding one commit: the accord config plus `extra` lines of config. */
function sandbox(extra: string): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG + extra });
  commitAll(repo);
  return repo;
}
const ticket = (repo: string, id: string): string => join(repo, 'accord', 'tickets', id + '.md');
const listing = (repo: string): string[] => (existsSync(join(repo, 'accord', 'tickets')) ? readdirSync(join(repo, 'accord', 'tickets')).sort() : []);

it('risk:complex-branching new ticket assigns from the team pattern (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('ids:\n  pattern: "FEAT-{n}"\n');
  const first = await run(['new', 'ticket', '--type', 'story'], repo);
  expect(first.code).toBe(0);
  expect(first.out).toBe('accord/tickets/FEAT-1.md\n');
  const second = await run(['new', 'ticket', '--type', 'story'], repo);
  expect(second.out).toBe('accord/tickets/FEAT-2.md\n');
  expect(readFileSync(ticket(repo, 'FEAT-2'), 'utf8')).toContain('id: "FEAT-2"');
  // a FEAT-7 held only on another branch of the clone is never reused
  gitRun(repo, 'update-ref', 'refs/remotes/origin/t/FEAT-7', 'HEAD');
  const third = await run(['new', 'ticket', '--type', 'story'], repo);
  expect(third.out).toBe('accord/tickets/FEAT-8.md\n');
  const lint = await run(['lint'], repo);
  expect(lint.err + lint.out).not.toContain('lint.id-convention');
  expect(lint.code).toBe(0);
});

it('risk:complex-branching a hand-typed id is refused while the pattern assigns (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('ids:\n  pattern: "FEAT-{n}"\n');
  const before = listing(repo);
  const { code, err } = await run(['new', 'ticket', 'FEAT-5'], repo);
  expect(code).toBe(2);
  expect(err).toContain('FEAT-5 was typed by hand');
  expect(err).toContain('ids');
  expect(listing(repo)).toEqual(before);
});

it('risk:complex-branching a pattern with {type} renders the configured prefix per type (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('ids:\n  pattern: "{type}-{n}"\n  types: { story: FEAT, bug: DEFECT, epic: EPIC }\n');
  expect((await run(['new', 'ticket', '--type', 'story'], repo)).out).toBe('accord/tickets/FEAT-1.md\n');
  expect((await run(['new', 'ticket', '--type', 'bug'], repo)).out).toBe('accord/tickets/DEFECT-1.md\n');
  expect((await run(['new', 'ticket', '--type', 'epic'], repo)).out).toBe('accord/tickets/EPIC-1.md\n');
  expect((await run(['new', 'ticket', '--type', 'story'], repo)).out).toBe('accord/tickets/FEAT-2.md\n');
});

it('risk:complex-branching a pattern with {initials} keeps the people flow (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('people:\n  "an@example.com": AN\nids:\n  pattern: "{type}-{initials}-{n}"\n  types: { story: FEAT }\n');
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  expect((await run(['new', 'ticket', '--type', 'story'], repo)).out).toBe('accord/tickets/FEAT-AN-1.md\n');
  gitRun(repo, 'config', 'user.email', 'bo@example.com');
  const before = listing(repo);
  const refused = await run(['new', 'ticket', '--type', 'story'], repo);
  expect(refused.code).toBe(2);
  expect(refused.err).toContain('bo@example.com is not registered');
  expect(listing(repo)).toEqual(before);
});

it('risk:complex-branching with no ids key the ids are today\'s and a pattern-free repository needs an id (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('people:\n  "an@example.com": AN\n');
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  expect((await run(['new', 'ticket', '--type', 'bug'], repo)).out).toBe('accord/tickets/BUG-AN-1.md\n');
  const bare = sandbox('');
  const { code, err } = await run(['new', 'ticket'], bare);
  expect(code).toBe(2);
  expect(err).toContain('a ticket id is required');
  expect(existsSync(ticket(bare, 'FEAT-1'))).toBe(false);
});

const TRACKER = 'ids:\n  mode: tracker\n  projects: [ENG]\n';

it('risk:complex-branching tracker mode takes a given key and refuses a bad one (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox(TRACKER);
  const first = await run(['new', 'ticket', 'ENG-123', '--type', 'story'], repo);
  expect(first.code).toBe(0);
  expect(first.out).toBe('accord/tickets/ENG-123.md\n');
  expect(readFileSync(ticket(repo, 'ENG-123'), 'utf8')).toContain('id: "ENG-123"');
  const lint = await run(['lint'], repo); // no people table is needed, and the key passes the convention
  expect(lint.err + lint.out).not.toContain('lint.id-convention');
  expect(lint.code).toBe(0);
  // a key only on another branch of the clone, and a key only as a claim
  commitAll(repo);
  const home = gitRun(repo, 'branch', '--show-current').trim();
  gitRun(repo, 'checkout', '-q', '-b', 'side');
  writeFiles(repo, { 'accord/tickets/ENG-8.md': readFileSync(ticket(repo, 'ENG-123'), 'utf8').replaceAll('ENG-123', 'ENG-8') });
  commitAll(repo);
  gitRun(repo, 'checkout', '-q', home);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/t/ENG-9', 'HEAD');
  const before = listing(repo);
  for (const [args, reason] of [
    [['new', 'ticket'], 'ENG-123'],
    [['new', 'ticket', 'eng-7'], 'tracker key'],
    [['new', 'ticket', 'ENG-0'], 'tracker key'],
    [['new', 'ticket', 'OPS-4'], 'ids.projects'],
    [['new', 'ticket', 'ENG-123'], 'already'],
    [['new', 'ticket', 'ENG-8'], 'already'],
    [['new', 'ticket', 'ENG-9'], 'already'],
  ] as const) {
    const refused = await run([...args], repo);
    expect(refused.code, args.join(' ')).toBe(2);
    expect(refused.err, args.join(' ')).toContain(reason);
    expect(listing(repo), args.join(' ')).toEqual(before);
  }
  // a key never seen before is taken, and the working tree of the other branch stays out of this one
  expect((await run(['new', 'ticket', 'ENG-10'], repo)).out).toBe('accord/tickets/ENG-10.md\n');
});

it('risk:complex-branching tracker mode with no project list takes any well-formed key (ST-LN-50 t2-ac-1)', async () => {
  const repo = sandbox('ids:\n  mode: tracker\n');
  expect((await run(['new', 'ticket', 'PLAT_2-41', '--type', 'bug'], repo)).out).toBe('accord/tickets/PLAT_2-41.md\n');
  const refused = await run(['new', 'ticket', 'plat-1'], repo);
  expect(refused.code).toBe(2);
  expect(existsSync(ticket(repo, 'plat-1'))).toBe(false);
});

const NOTE = 'note: ids.pattern has no {initials}, so two people who create a ticket before either pushes can get the same id - add {initials} to ids.pattern in accord/config.yml to keep them apart\n';

it('risk:regression a pattern without {initials} prints one note that two people can get the same id, and the path and exit code stay', async () => {
  const repo = sandbox('ids:\n  pattern: "FEAT-{n}"\n');
  const r = await run(['new', 'ticket', '--type', 'story'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).toBe('accord/tickets/FEAT-1.md\n');
  expect(r.err).toBe(NOTE);
});

it('risk:regression a pattern with {initials}, the default pattern, tracker mode, a repository that assigns nothing and a refused shallow clone print no note', async () => {
  const people = 'people:\n  "an@example.com": AN\n';
  const cases = [
    ['a pattern with {initials}', people + 'ids:\n  pattern: "{type}-{initials}-{n}"\n', ['new', 'ticket', '--type', 'story']],
    ['the default pattern', people, ['new', 'ticket', '--type', 'story']],
    ['tracker mode', TRACKER, ['new', 'ticket', 'ENG-1', '--type', 'story']],
    ['assigns nothing', '', ['new', 'ticket', 'T-9', '--type', 'story']],
  ] as const;
  for (const [what, config, args] of cases) {
    const repo = sandbox(config);
    gitRun(repo, 'config', 'user.email', 'an@example.com');
    const r = await run([...args], repo);
    expect(r.code, what + ': ' + r.err).toBe(0);
    expect(r.err, what).not.toContain('same id');
  }
  const origin = sandbox('ids:\n  pattern: "FEAT-{n}"\n');
  writeFiles(origin, { 'accord/notes.txt': 'later\n' });
  commitAll(origin);
  const clone = mkdtempSync(join(tmpdir(), 'accord-shallow-'));
  repos.push(clone);
  gitRun(origin, 'clone', '-q', '--depth', '1', pathToFileURL(origin).href, clone);
  const refused = await run(['new', 'ticket', '--type', 'story'], clone);
  expect(refused.code).toBe(2);
  expect(refused.err).toContain('--unshallow');
  expect(refused.err).not.toContain('same id');
}, 120_000);
