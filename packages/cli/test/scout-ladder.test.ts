// Phase 9 D-01, D-02, D-03 (9-ac-1, 9-ac-2): a failing `accord scout check` prints the next scout dispatch one rung up the ladder, counted by the CLI from its own pending store keyed by the report file, never by a number the session passes.
// Real git, in-process runCli; the reply lives in its own temp folder outside the repository.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const reply = (path: string): string => `## Files\n- \`${path}\`\n\n## Facts\n- the export sits at src/a.ts:1\n`;
const lastLine = (out: string): string => out.trimEnd().split('\n').pop() as string;

/** A repository holding the config and src/a.ts, and a reply file outside it. */
function sandbox(config = CONFIG): { repo: string; file: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, 'src/a.ts': 'export const a = 1;\n' });
  commitMsg(repo, 'base');
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(folder);
  return { repo, file: join(folder, 'reply.md') };
}

const stored = (repo: string): string[] => {
  try {
    return readdirSync(join(repo, '.git', 'accord', 'scout-runs')).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
};

it('risk:complex-branching two failing replies in one file print retry 1/3 then retry 2/3 from the CLI own count (9-ac-1, D-03)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  const first = await run(['scout', 'check', file], repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(first.out).toContain('fail: ## Files lists src/missing.ts, which git does not track');
  expect(first.out).toContain('scout check failed: 1 failure\n');
  expect(lastLine(first.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');

  writeFileSync(file, reply('src/other-missing.ts'));
  const second = await run(['scout', 'check', file], repo);
  expect(second.code, second.out + second.err).toBe(1);
  expect(second.out).toContain('scout check failed: 1 failure\n');
  expect(lastLine(second.out)).toBe('retry 2/3: dispatch accord-scout model=sonnet effort=medium');
  expect(stored(repo)).toHaveLength(1);
  expect(readFileSync(join(repo, '.git', 'accord', 'scout-runs', stored(repo)[0]), 'utf8')).toContain('"v":1');
}, 120_000);

/** The stored ladder of the one report file the sandbox checks. */
function entryOf(repo: string): { file: string; json: { attempts: { asked: { model: string; effort: string }; at: string; sha: string }[]; last: { kind: string } } } {
  const name = stored(repo)[0];
  const file = join(repo, '.git', 'accord', 'scout-runs', name);
  return { file, json: JSON.parse(readFileSync(file, 'utf8')) };
}

it('risk:complex-branching four failing replies end with retry 1/3 to 3/3 and then the ask line, each attempt asked at its rung (9-ac-1, D-01, D-03)', async () => {
  const { repo, file } = sandbox();
  const lines: string[] = [];
  for (let i = 1; i <= 4; i++) {
    writeFileSync(file, reply(`src/missing-${i}.ts`));
    const r = await run(['scout', 'check', file], repo);
    expect(r.code, r.out + r.err).toBe(1);
    lines.push(lastLine(r.out));
  }
  expect(lines.slice(0, 3)).toEqual([
    'retry 1/3: dispatch accord-scout model=haiku effort=high',
    'retry 2/3: dispatch accord-scout model=sonnet effort=medium',
    'retry 3/3: dispatch accord-scout model=opus effort=medium',
  ]);
  expect(lines[3].startsWith('ask the owner:')).toBe(true);
  expect(lines[3]).not.toContain('\\');
  expect(entryOf(repo).json.attempts.map((a) => `${a.asked.model} ${a.asked.effort}`)).toEqual(['haiku low', 'haiku high', 'sonnet medium', 'opus medium']);
}, 120_000);

it('risk:regression no option of scout check takes an attempt number, so the session passes none (9-ac-1, D-03)', async () => {
  const { repo } = sandbox();
  const help = await run(['scout', 'check', '--help'], repo);
  expect(help.code).toBe(0);
  expect(help.out).toContain('--ticket');
  expect(help.out).not.toMatch(/attempt|retry|--try|--round|--rung/i);
  const refused = await run(['scout', 'check', 'reply.md', '--attempt', '2'], repo);
  expect(refused.code).not.toBe(0);
}, 120_000);

it('risk:regression a check of the same bytes again reprints the same last line and adds no attempt (D-03, R3)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  const a = await run(['scout', 'check', file], repo);
  const b = await run(['scout', 'check', file], repo);
  expect(lastLine(a.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(lastLine(b.out)).toBe(lastLine(a.out));
  expect(entryOf(repo).json.attempts).toHaveLength(1);
  writeFileSync(file, reply('src/other-missing.ts'));
  const c = await run(['scout', 'check', file], repo);
  expect(lastLine(c.out)).toBe('retry 2/3: dispatch accord-scout model=sonnet effort=medium');
}, 120_000);

it('risk:complex-branching a pass prints no ladder line and a failing reply after it starts again at retry 1/3 (9-ac-1, R3)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  expect(lastLine((await run(['scout', 'check', file], repo)).out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  writeFileSync(file, reply('src/a.ts'));
  const passed = await run(['scout', 'check', file], repo);
  expect(passed.code, passed.out + passed.err).toBe(0);
  expect(passed.out.endsWith('scout check passed\n')).toBe(true);
  expect(passed.out).not.toContain('retry');
  // the step-4 re-run of the same passing bytes prints the same and adds nothing
  const again = await run(['scout', 'check', file], repo);
  expect(again.out).toBe(passed.out);
  writeFileSync(file, reply('src/another-missing.ts'));
  const next = await run(['scout', 'check', file], repo);
  expect(lastLine(next.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(entryOf(repo).json.attempts).toHaveLength(1);
}, 120_000);

it('risk:regression a ladder idle for more than 24 hours restarts and an entry older than 30 days is pruned on the next write (R2)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  await run(['scout', 'check', file], repo);
  const first = entryOf(repo);
  const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
  first.json.attempts.forEach((a) => (a.at = ago(25 * 3600 * 1000)));
  writeFileSync(first.file, JSON.stringify(first.json) + '\n');
  // another report file's entry, last touched 31 days ago
  const old = join(repo, '.git', 'accord', 'scout-runs', '0123456789abcdef.json');
  const aged = { n: 1, sha: 'x', kind: 'first', asked: { model: 'haiku', effort: 'low' }, pass: false, kinds: [], at: ago(31 * 24 * 3600 * 1000) };
  writeFileSync(old, JSON.stringify({ v: 1, file: 'x', start: { model: 'haiku', effort: 'low' }, attempts: [aged], last: { kind: 'retry' } }) + '\n');
  writeFileSync(file, reply('src/other-missing.ts'));
  const r = await run(['scout', 'check', file], repo);
  expect(lastLine(r.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(existsSync(old)).toBe(false);
  expect(stored(repo)).toHaveLength(1);
}, 120_000);

it('risk:complex-branching models.scout sonnet medium gives one repair, opus medium, and then the ask line (9-ac-2, D-02)', async () => {
  const { repo, file } = sandbox(CONFIG + 'models:\n  scout: { model: sonnet, effort: medium }\n');
  writeFileSync(file, reply('src/missing.ts'));
  const a = await run(['scout', 'check', file], repo);
  expect(a.code, a.out + a.err).toBe(1);
  expect(lastLine(a.out)).toBe('retry 1/1: dispatch accord-scout model=opus effort=medium');
  writeFileSync(file, reply('src/other-missing.ts'));
  const b = await run(['scout', 'check', file], repo);
  expect(lastLine(b.out).startsWith('ask the owner:')).toBe(true);
}, 120_000);

it('risk:regression a store that does not parse is replaced and the check still exits 1 with retry 1/3 (T-09-02)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  await run(['scout', 'check', file], repo);
  const { file: store } = entryOf(repo);
  writeFileSync(store, '{ this is not json');
  writeFileSync(file, reply('src/other-missing.ts'));
  const r = await run(['scout', 'check', file], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(lastLine(r.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(entryOf(repo).json.attempts).toHaveLength(1);
}, 120_000);

it('risk:concurrency a store the lock keeps out never changes the exit code: the ladder line comes from no history and one line says the attempt was not kept (T-09-02)', async () => {
  const { repo, file } = sandbox();
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(join(repo, '.git', 'accord', 'holds.lock'), '');
  writeFileSync(file, reply('src/missing.ts'));
  const r = await run(['scout', 'check', file], repo);
  expect(r.code, r.out + r.err).toBe(1);
  const lines = r.out.trimEnd().split('\n');
  expect(lines[lines.length - 2]).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(lines[lines.length - 1]).toMatch(/^attempts not kept: the hold file is locked/);
  expect(stored(repo)).toHaveLength(0);
}, 120_000);

it.runIf(process.platform === 'win32')('risk:regression on win32 the same report reached through another letter case has the same key (R2)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  await run(['scout', 'check', file], repo);
  writeFileSync(file, reply('src/other-missing.ts'));
  const r = await run(['scout', 'check', file.toUpperCase()], repo);
  expect(lastLine(r.out)).toBe('retry 2/3: dispatch accord-scout model=sonnet effort=medium');
  expect(stored(repo)).toHaveLength(1);
}, 120_000);
