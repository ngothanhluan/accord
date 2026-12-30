// Phase 9 D-01, D-02, D-03 (9-ac-1, 9-ac-2): a failing `accord scout check` prints the next scout dispatch one rung up the ladder, counted by the CLI from its own pending store keyed by the report file, never by a number the session passes.
// Real git, in-process runCli; the reply lives in its own temp folder outside the repository.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, makeEmptyRepo, makeLegacyLaneRepo, run, writeFiles } from './helpers/repo.js';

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
  const aged = { n: 1, sha: 'a'.repeat(64), kind: 'first', asked: { model: 'haiku', effort: 'low' }, pass: false, kinds: [], candidates: { listed: 0, confirmed: 0, rejected: 0 }, at: ago(31 * 24 * 3600 * 1000) };
  writeFileSync(old, JSON.stringify({ v: 1, file: 'x', start: { model: 'haiku', effort: 'low' }, attempts: [aged], last: { kind: 'pass' } }) + '\n');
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

// What a stopped process or a hand edit can leave. Each row damages a store that holds two attempts; `sameReply` checks the last reply again, the case in which the stored step is printed as it is.
type Stored = { attempts: unknown[]; last: unknown };
const DAMAGED: [string, (entry: Stored) => void, boolean][] = [
  ['an attempt that is null', (e) => (e.attempts = [null]), false],
  ['a last step that is null', (e) => (e.last = null), false],
  ['an attempt that has no date', (e) => delete (e.attempts[0] as { at?: string }).at, false],
  ['a last step that is a retry with no rung', (e) => (e.last = { kind: 'retry' }), true],
];

it.each(DAMAGED)('risk:regression a stored entry with %s is read as no entry: the check exits 1 with retry 1/3 and replaces the file', async (_name, damage, sameReply) => {
  const { repo, file } = sandbox();
  writeFileSync(file, reply('src/missing.ts'));
  await run(['scout', 'check', file], repo);
  writeFileSync(file, reply('src/other-missing.ts'));
  await run(['scout', 'check', file], repo);
  const { file: store, json } = entryOf(repo);
  damage(json);
  writeFileSync(store, JSON.stringify(json) + '\n');
  if (!sameReply) writeFileSync(file, reply('src/third-missing.ts'));
  const r = await run(['scout', 'check', file], repo);
  expect(r.code, r.out + r.err).toBe(1);
  expect(lastLine(r.out), r.out).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  expect(entryOf(repo).json.attempts).toHaveLength(1);
}, 120_000);

it('risk:data-loss an old temporary file of the store is removed on the next write, while a fresh one and another file of the folder stay', async () => {
  const { repo, file } = sandbox();
  const folder = join(repo, '.git', 'accord', 'scout-runs');
  mkdirSync(folder, { recursive: true });
  const before31days = new Date(Date.now() - 31 * 24 * 3600 * 1000);
  const [old, fresh, other] = ['0123456789abcdef.json.4321.tmp', 'fedcba9876543210.json.4321.tmp', 'notes.txt'].map((n) => join(folder, n));
  for (const path of [old, fresh, other]) writeFileSync(path, 'x\n');
  for (const path of [old, other]) utimesSync(path, before31days, before31days);
  writeFileSync(file, reply('src/missing.ts'));
  await run(['scout', 'check', file], repo);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(fresh)).toBe(true);
  expect(existsSync(other)).toBe(true);
}, 120_000);

it('risk:concurrency a store the lock keeps out never changes the exit code, and the ladder ends there: one line says the attempt was not kept and the last line is the ask line, never a retry that cannot be counted (T-09-02, 9-ac-1, D-07, WR-01)', async () => {
  const { repo, file } = sandbox();
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(join(repo, '.git', 'accord', 'holds.lock'), '');
  for (const path of ['src/missing.ts', 'src/other-missing.ts', 'src/third-missing.ts']) {
    writeFileSync(file, reply(path));
    const r = await run(['scout', 'check', file], repo);
    expect(r.code, r.out + r.err).toBe(1);
    const lines = r.out.trimEnd().split('\n');
    expect(r.out).not.toContain('retry');
    expect(lines[lines.length - 2]).toMatch(/^attempts not kept: the hold file is locked/);
    expect(lines[lines.length - 1].startsWith('ask the owner:')).toBe(true);
    expect(lines[lines.length - 1]).toContain('could not be counted');
  }
  expect(stored(repo)).toHaveLength(0);
}, 120_000);

it('risk:concurrency a passing check with the store locked still exits 0 and prints no ladder line (T-09-02, WR-01)', async () => {
  const { repo, file } = sandbox();
  mkdirSync(join(repo, '.git', 'accord'), { recursive: true });
  writeFileSync(join(repo, '.git', 'accord', 'holds.lock'), '');
  writeFileSync(file, reply('src/a.ts'));
  const r = await run(['scout', 'check', file], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).not.toContain('ask the owner');
  expect(r.out).not.toContain('retry');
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

// Phase 9 D-05, D-06, D-07 (9-ac-4): the candidates dispatch is not a repair, at most two go uncounted, and a saved or approved report asks for none.
const WIDGET_FILES = (importers: number): Record<string, string> => {
  const files: Record<string, string> = { 'src/widget.ts': 'export function makeWidget() {}\n' };
  for (let i = 0; i < importers; i++) files[`src/imp${String(i).padStart(2, '0')}.ts`] = "import { makeWidget } from './widget.js';\nmakeWidget();\n";
  return files;
};

function wired(importers: number, config = CONFIG): { repo: string; file: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': config, ...WIDGET_FILES(importers) });
  commitMsg(repo, 'base');
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(folder);
  return { repo, file: join(folder, 'reply.md') };
}

const ONLY = '## Files\n- `src/widget.ts`\n\n## Facts\n- the export sits at src/widget.ts:1\n';
const pad = (i: number): string => `src/imp${String(i).padStart(2, '0')}.ts`;
/** `## Wiring` lines for importers `from` to `to - 1`, each untouched and citing its own line `cite`. */
const wiring = (from: number, to: number, cite = 1): string =>
  '## Wiring\n' + Array.from({ length: to - from }, (_, k) => `- \`${pad(from + k)}\` - untouched - no change, \`${pad(from + k)}:${cite}\``).join('\n') + '\n';

it('risk:complex-branching a candidates-only failure prints the candidates line at haiku low, and a real failure after it prints retry 1/3 at haiku high (9-ac-4, D-07)', async () => {
  const { repo, file } = wired(2);
  writeFileSync(file, ONLY);
  const first = await run(['scout', 'check', file], repo);
  expect(first.code, first.out + first.err).toBe(1);
  expect(lastLine(first.out).startsWith('candidates: 2 to answer: dispatch accord-scout model=haiku effort=low with the reply and this output;')).toBe(true);
  expect(lastLine(first.out)).toContain('this dispatch is not a repair');
  // the answer cites a line beyond its file: a real failure, the first repair
  writeFileSync(file, ONLY + wiring(0, 2, 99));
  const second = await run(['scout', 'check', file], repo);
  expect(second.code, second.out + second.err).toBe(1);
  expect(second.out).toContain('does not resolve');
  expect(lastLine(second.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
}, 120_000);

it('risk:complex-branching two candidate passes go uncounted and a third candidates-only failure counts as a repair (9-ac-4, D-07, owner bound 2026-12-04)', async () => {
  const { repo, file } = wired(3);
  writeFileSync(file, ONLY);
  const a = await run(['scout', 'check', file], repo);
  expect(lastLine(a.out).startsWith('candidates: 3 to answer:')).toBe(true);
  writeFileSync(file, ONLY + wiring(0, 1));
  const b = await run(['scout', 'check', file], repo);
  expect(lastLine(b.out).startsWith('candidates: 2 to answer: dispatch accord-scout model=haiku effort=low')).toBe(true);
  writeFileSync(file, ONLY + wiring(0, 2));
  const c = await run(['scout', 'check', file], repo);
  expect(c.code, c.out + c.err).toBe(1);
  expect(lastLine(c.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
  const kinds = (entryOf(repo).json.attempts as unknown as { kind: string }[]).map((x) => x.kind);
  expect(kinds).toEqual(['first', 'candidates', 'candidates']);
}, 120_000);

it('risk:complex-branching models.scout sonnet medium makes the candidates line name sonnet medium (9-ac-4, D-02, D-07)', async () => {
  const { repo, file } = wired(1, CONFIG + 'models:\n  scout: { model: sonnet, effort: medium }\n');
  writeFileSync(file, ONLY);
  const r = await run(['scout', 'check', file], repo);
  expect(lastLine(r.out).startsWith('candidates: 1 to answer: dispatch accord-scout model=sonnet effort=medium')).toBe(true);
}, 120_000);

it('risk:calculation 16 importers list 12, print the left-out line before the verdict, pass when answered in 12 Wiring lines whatever the rest holds, and fail a 13th line as a counted failure (9-ac-3, D-05, Ruling Wiring budget)', async () => {
  const { repo, file } = wired(16);
  writeFileSync(file, ONLY);
  const first = await run(['scout', 'check', file], repo);
  expect(first.out.split('\n').filter((l) => l.startsWith('fail: candidate '))).toHaveLength(12);
  expect(first.out).toContain('candidates left out: 4 (beyond the first 12; not required)\nscout check failed: 12 failures\n');
  expect(lastLine(first.out).startsWith('candidates: 12 to answer:')).toBe(true);
  expect(lastLine(first.out)).toContain('## Wiring has its own budget of at most 12 lines, one per candidate, and does not count toward the 30-line cap of the rest of the reply');
  // 12 Wiring lines answer the 12 listed; the rest of the reply runs to 32 lines that are not blank
  const facts = Array.from({ length: 30 }, (_, i) => `- fact ${i} at src/widget.ts:1`).join('\n');
  const body = '## Files\n- `src/widget.ts`\n\n## Facts\n' + facts + '\n\n';
  writeFileSync(file, body + wiring(0, 12));
  const ok = await run(['scout', 'check', file], repo);
  expect(ok.code, ok.out + ok.err).toBe(0);
  expect(ok.out).toContain('candidates left out: 4');
  // a 13th Wiring line (the first left-out importer) is over the budget
  writeFileSync(file, body + wiring(0, 13));
  const over = await run(['scout', 'check', file], repo);
  expect(over.code, over.out + over.err).toBe(1);
  expect(over.out).toContain('fail: ## Wiring has 13 lines that are not blank, over its own budget of 12 (one line per candidate)');
  expect(lastLine(over.out)).toBe('retry 1/3: dispatch accord-scout model=haiku effort=high');
}, 120_000);

it('risk:regression the candidates line takes no number from the reply length: a 37-line first reply gets the line of a short one and no failure about its length (9-ac-4, Ruling no check of the rest)', async () => {
  const short = wired(2);
  writeFileSync(short.file, ONLY);
  const a = await run(['scout', 'check', short.file], short.repo);
  const long = wired(2);
  const facts = Array.from({ length: 33 }, (_, i) => `- fact ${i} at src/widget.ts:1`).join('\n');
  writeFileSync(long.file, '## Files\n- `src/widget.ts`\n\n## Facts\n' + facts + '\n');
  const b = await run(['scout', 'check', long.file], long.repo);
  expect(b.code, b.out + b.err).toBe(1);
  expect(b.out.split('\n').filter((l) => l.startsWith('fail: ')).every((l) => l.startsWith('fail: candidate '))).toBe(true);
  expect(lastLine(b.out)).toBe(lastLine(a.out));
  expect(lastLine(b.out)).not.toMatch(/-\d/);
}, 120_000);

it('risk:security a saved scout report asks for no candidate, and a report holding skipped: lists none (9-ac-4, R4)', async () => {
  const { repo } = wired(2);
  writeFiles(repo, { 'accord/tickets/T-1/scout.md': ONLY });
  commitMsg(repo, 'saved report');
  const saved = await run(['scout', 'check', 'accord/tickets/T-1/scout.md'], repo);
  expect(saved.code, saved.out + saved.err).toBe(0);
  expect(saved.out).not.toContain('candidate');
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(folder);
  const file = join(folder, 'reply.md');
  writeFileSync(file, ONLY + '\nskipped: the owner said so\n');
  const skipped = await run(['scout', 'check', file], repo);
  expect(skipped.code, skipped.out + skipped.err).toBe(0);
  expect(skipped.out).not.toContain('candidate');
}, 120_000);

it('risk:calculation the pending store keeps candidates counts per attempt: 3, 0, 0 on the first reply and 3, 1, 2 on its answer (D-05, D-08)', async () => {
  const { repo, file } = wired(3);
  const answer =
    '## Files\n- `src/widget.ts`\n- `src/imp00.ts`\n\n## Facts\n- the export sits at src/widget.ts:1\n\n## Wiring\n' +
    '- `src/imp00.ts` - touched - it calls makeWidget, `src/imp00.ts:2`\n' +
    '- `src/imp01.ts` - untouched - no change, `src/imp01.ts:1`\n' +
    '- `src/imp02.ts` - untouched - no change, `src/imp02.ts:1`\n';
  writeFileSync(file, ONLY);
  await run(['scout', 'check', file], repo);
  writeFileSync(file, answer);
  const passed = await run(['scout', 'check', file], repo);
  expect(passed.code, passed.out + passed.err).toBe(0);
  const counts = (entryOf(repo).json.attempts as unknown as { candidates: { listed: number; confirmed: number; rejected: number } }[]).map((a) => a.candidates);
  expect(counts).toEqual([
    { listed: 3, confirmed: 0, rejected: 0 },
    { listed: 3, confirmed: 1, rejected: 2 },
  ]);
}, 120_000);

it('risk:security accord approve judges a saved report with no candidate requirement (9-ac-4, R4)', async () => {
  const repo = makeLegacyLaneRepo({ 'src/a.ts': 'export function useA() {}\n', 'src/b.ts': 'useA();\n', 'accord/tickets/T-1/scout.md': '## Files\n- `src/a.ts`\n' });
  dirs.push(repo);
  const r = await run(['approve', 'T-1'], repo);
  expect(r.code, r.out + r.err).toBe(0);
  expect(r.out).not.toContain('candidate');
}, 120_000);
