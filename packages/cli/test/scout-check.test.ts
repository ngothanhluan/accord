// ST-LN-81: `accord scout check <file>` judges a scout report against the files git tracks.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseScoutReport, renderSkill } from '@accord-dev/accord-core';
import type { SkillKey } from '@accord-dev/accord-core';
import { expect, it } from 'vitest';
import { CONFIG, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { blobBatches, gitTreeAt, hasLocalChanges, lastCommitOf, readBlobs } from '../src/load/fs.js';
import { cleanup, commitMsg, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const REPORT_HEAD = '## Files\n- `packages/core/src/load/config.ts`\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';
const row = (allowed: string) => REPORT_HEAD + '| no other caller of loadConfig | `loadConfig\\(` | `packages/` | ' + allowed + ' |\n';

it('ac-1 a logged absence claim that its own search contradicts fails the check', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'packages/core/src/load/config.ts': 'export function loadConfig(text: string) {\n  return text;\n}\n',
      'packages/cli/src/commands/init.ts': "import { loadConfig } from './x.js';\nexport const c = loadConfig('a');\n",
    });
    commitMsg(repo, 'fixture');
    writeFiles(repo, { 'packages/cli/src/scratch.ts': 'loadConfig(1);\n' });
    writeFileSync(join(repo, 'report.md'), row('`packages/core/src/load/config.ts`'));

    const failing = await run(['scout', 'check', 'report.md'], repo);
    expect(failing.code).toBe(1);
    expect(failing.out).toContain('no other caller of loadConfig');
    expect(failing.out).toContain('packages/cli/src/commands/init.ts:2');
    expect(failing.out).not.toContain('scratch.ts');
    expect(failing.out).not.toContain('\\');

    writeFileSync(join(repo, 'report.md'), row('`packages/core/src/load/config.ts, packages/cli/src/commands/init.ts`'));
    const passing = await run(['scout', 'check', 'report.md'], repo);
    expect(passing.code).toBe(0);
    expect(passing.out.endsWith('scout check passed\n')).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('ac-2 a citation that does not resolve fails the check', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'packages/core/src/gate/scope.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n',
    });
    commitMsg(repo, 'fixture');
    writeFiles(repo, { 'packages/core/src/missing.ts': '1\n2\n3\n4\n5\n' });
    writeFileSync(
      join(repo, 'report.md'),
      [
        '## Files',
        '- `packages/core/src/gate/scope.ts`',
        '',
        '## Facts',
        '- the rule sits at packages/core/src/gate/scope.ts:9999',
        '- the helper sits at packages/core/src/missing.ts:3',
        '- the first line is packages/core/src/gate/scope.ts:1',
        '',
      ].join('\n'),
    );

    const failing = await run(['scout', 'check', 'report.md'], repo);
    expect(failing.code).toBe(1);
    expect(failing.out).toContain('citation packages/core/src/gate/scope.ts:9999 does not resolve: packages/core/src/gate/scope.ts has 3 lines');
    expect(failing.out).toContain('citation packages/core/src/missing.ts:3 does not resolve: git does not track packages/core/src/missing.ts');
    expect(failing.out).toContain('scout check failed: 2 failures');
    expect(failing.out).not.toContain('scope.ts:1 does not resolve');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching a saved report is not contradicted by its own ticket files or the research records its ticket lists', async () => {
  const repo = makeEmptyRepo();
  try {
    const report = [
      '## Files',
      '- `src/load/config.ts`',
      '',
      '## Absent',
      '| Claim | Pattern | Folders | Allowed hits |',
      '|---|---|---|---|',
      '| no other caller of loadConfig | `loadConfig[(]` | . | `src/load/config.ts` |',
      '',
      '## Facts',
      '- loadConfig(5) is defined at src/load/config.ts:1',
      '',
    ].join('\n');
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'src/load/config.ts': 'export function loadConfig() {}\n',
      'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: ['research: ["accord/research/2026-01-01-r.md"]'], body: LANE_BODY + 'loadConfig(1)\n' }),
      'accord/tickets/T-1/plan.md': 'loadConfig(2)\n',
      'accord/research/2026-01-01-r.md': 'loadConfig(3)\n',
      'accord/research/other.md': 'loadConfig(4)\n',
      'accord/tickets/T-1/scout.md': report,
    });
    commitMsg(repo, 'fixture');

    const saved = await run(['scout', 'check', 'accord/tickets/T-1/scout.md'], repo);
    expect(saved.code).toBe(1);
    expect(saved.out).toContain('accord/research/other.md:1');
    expect(saved.out).toContain('scout check failed: 1 failure');
    expect(saved.out).not.toContain('accord/tickets/T-1.md:');
    expect(saved.out).not.toContain('accord/tickets/T-1/plan.md:');
    expect(saved.out).not.toContain('accord/tickets/T-1/scout.md:');
    expect(saved.out).not.toContain('2026-01-01-r.md:');

    writeFileSync(join(repo, 'report.md'), report);
    const outside = await run(['scout', 'check', 'report.md'], repo);
    expect(outside.code).toBe(1);
    expect(outside.out).toContain('accord/tickets/T-1.md:');

    const named = await run(['scout', 'check', 'report.md', '--ticket', 'T-1'], repo);
    expect(named.out).toContain('accord/research/other.md:1');
    expect(named.out).not.toContain('accord/tickets/T-1.md:');
    expect(named.out).not.toContain('accord/tickets/T-1/plan.md:');
    expect(named.out).not.toContain('accord/tickets/T-1/scout.md:');
    expect(named.out).not.toContain('2026-01-01-r.md:');
    expect(named.out).toContain('scout check failed: 1 failure');

    const unknown = await run(['scout', 'check', 'report.md', '--ticket', 'NOPE-9'], repo);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('NOPE-9');

    // the option wins over the ticket a saved report's own path names
    const other = await run(['scout', 'check', 'accord/tickets/T-1/scout.md', '--ticket', 'NOPE-9'], repo);
    expect(other.code).toBe(2);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('ac-3 the check computes the lane lift conditions from the report file list', async () => {
  const repo = makeEmptyRepo();
  try {
    const line = 'export const v = 1;\n';
    const paths = [
      'packages/core/src/load/a.ts',
      'packages/core/src/load/b.ts',
      'packages/core/src/load/c.ts',
      'packages/cli/src/commands/x.ts',
      'packages/cli/src/commands/y.ts',
      'packages/cli/src/commands/deep/z.ts',
      'packages/cli/test/scout.test.ts',
      'packages/core/src/generated/skills.ts',
    ];
    writeFiles(repo, {
      'accord/config.yml': CONFIG + 'sensitive:\n  interface:\n    - packages/cli/src/commands/x.ts\ngenerated:\n  - packages/core/src/generated/\n',
      ...Object.fromEntries(paths.map((p) => [p, line])),
    });
    commitMsg(repo, 'fixture');
    writeFileSync(join(repo, 'report.md'), '## Files\n' + paths.map((p) => '- `' + p + '`\n').join(''));

    const out = await run(['scout', 'check', 'report.md'], repo);
    expect(out.code).toBe(0);
    expect(out.out).toContain(
      [
        'expected files: 6 (packages/cli/src/commands/deep/z.ts, packages/cli/src/commands/x.ts, packages/cli/src/commands/y.ts, packages/core/src/load/a.ts, packages/core/src/load/b.ts, packages/core/src/load/c.ts)',
        'code areas: 2 (packages/cli/src/commands, packages/core/src/load)',
        'sensitive: packages/cli/src/commands/x.ts is under packages/cli/src/commands/x.ts (interface), accord/config.yml:15',
        'lifts to lane M: more than 5 expected files; a listed sensitive area',
        'scout check passed',
        '',
      ].join('\n'),
    );
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching blob reads at a commit split into bounded batches and keep their order', () => {
  expect(blobBatches([10, 30, 5, 5], 16)).toEqual([[0], [1], [2, 3]]);
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'a.txt': 'a'.repeat(10), 'b.txt': 'b'.repeat(30), 'c.txt': 'c'.repeat(5), 'd.txt': 'd'.repeat(5) });
    const commit = commitMsg(repo, 'fixture');
    const blobs = gitTreeAt(repo, commit);
    expect(blobs.map((b) => [b.path, b.size])).toEqual([
      ['a.txt', 10],
      ['b.txt', 30],
      ['c.txt', 5],
      ['d.txt', 5],
    ]);
    expect(readBlobs(repo, blobs, 'test', 16)).toEqual(['a'.repeat(10), 'b'.repeat(30), 'c'.repeat(5), 'd'.repeat(5)]);
    expect(lastCommitOf(repo, 'a.txt')).toBe(commit);
    expect(hasLocalChanges(repo, 'a.txt')).toBe(false);
    writeFiles(repo, { 'a.txt': 'changed' });
    expect(hasLocalChanges(repo, 'a.txt')).toBe(true);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing accord scout check passes a Files list that writes a path with a trailing colon (8-ac-8)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'packages/x/a.ts': 'export const a = 1;\n',
      'packages/x/b.ts': 'export const b = 2;\n',
    });
    commitMsg(repo, 'fixture');
    writeFileSync(join(repo, 'report.md'), '## Files\n- packages/x/a.ts: defines x\n- `packages/x/b.ts`: wires x\n');

    const out = await run(['scout', 'check', 'report.md'], repo);
    expect(out.out).not.toContain('which git does not track');
    expect(out.out).toContain('expected files: 2 (packages/x/a.ts, packages/x/b.ts)');
    expect(out.out.endsWith('scout check passed\n')).toBe(true);
    expect(out.code).toBe(0);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing accord scout check reads a citation written with backslashes (8-ac-8)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'packages/x/a.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n',
    });
    commitMsg(repo, 'fixture');
    writeFileSync(join(repo, 'report.md'), '## Files\n- packages\\x\\a.ts\n\n## Facts\n- the rule sits at packages\\x\\a.ts:3\n- also `packages\\x\\a.ts:2`\n');
    const passing = await run(['scout', 'check', 'report.md'], repo);
    expect(passing.out).not.toContain('does not resolve');
    expect(passing.out.endsWith('scout check passed\n')).toBe(true);
    expect(passing.code).toBe(0);

    // read, not ignored: a line past the end still fails, and the printed path holds no backslash
    writeFileSync(join(repo, 'report.md'), '## Files\n- packages/x/a.ts\n\n## Facts\n- the rule sits at packages\\x\\a.ts:99\n');
    const failing = await run(['scout', 'check', 'report.md'], repo);
    expect(failing.code).toBe(1);
    expect(failing.out).toContain('citation packages/x/a.ts:99 does not resolve: packages/x/a.ts has 3 lines');
    expect(failing.out).not.toContain('\\');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching a shortened path with one tracked match is expanded and one with none or several still fails (8-ac-8)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'packages/x/a.ts': 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n',
      'packages/y/a.ts': 'export const a = 1;\n',
    });
    commitMsg(repo, 'fixture');

    writeFileSync(join(repo, 'report.md'), '## Files\n- x/a.ts: the writer\n\n## Facts\n- the rule sits at x/a.ts:3\n');
    const one = await run(['scout', 'check', 'report.md'], repo);
    expect(one.out).toContain('expanded x/a.ts to packages/x/a.ts\n');
    expect(one.out.match(/expanded /g)?.length).toBe(1);
    expect(one.out).toContain('expected files: 1 (packages/x/a.ts)');
    expect(one.out.endsWith('scout check passed\n')).toBe(true);
    expect(one.code).toBe(0);

    // a citation past the end of the expanded file still fails, naming the full path
    writeFileSync(join(repo, 'report.md'), '## Files\n- packages/x/a.ts\n\n## Facts\n- the rule sits at x/a.ts:99\n');
    const past = await run(['scout', 'check', 'report.md'], repo);
    expect(past.code).toBe(1);
    expect(past.out).toContain('citation x/a.ts:99 does not resolve: packages/x/a.ts has 3 lines');

    // several matches: no guess
    writeFileSync(join(repo, 'report.md'), '## Files\n- a.ts\n');
    const several = await run(['scout', 'check', 'report.md'], repo);
    expect(several.code).toBe(1);
    expect(several.out).toContain('fail: ## Files lists a.ts, which git does not track');
    expect(several.out).not.toContain('expanded');

    // no match
    writeFileSync(join(repo, 'report.md'), '## Files\n- q/none.ts\n\n## Facts\n- see q/none.ts:2\n');
    const none = await run(['scout', 'check', 'report.md'], repo);
    expect(none.code).toBe(1);
    expect(none.out).toContain('fail: ## Files lists q/none.ts, which git does not track');
    expect(none.out).toContain('citation q/none.ts:2 does not resolve: git does not track q/none.ts');
    expect(none.out).not.toContain('expanded');

    // New files is never expanded
    writeFileSync(join(repo, 'report.md'), '## Files\n- packages/x/a.ts\n\n## New files\n- x/a.ts\n');
    const fresh = await run(['scout', 'check', 'report.md'], repo);
    expect(fresh.out).not.toContain('expanded');
    expect(fresh.out).toContain('expected files: 2 (packages/x/a.ts, x/a.ts)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:complex-branching absence claims do not search .claude/ or .agents/ (8-ac-8)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'src/a.ts': 'export const a = 1;\n',
      '.claude/skills/x/SKILL.md': 'call widgetThing here\n',
      '.agents/skills/x/SKILL.md': 'call widgetThing here\n',
    });
    commitMsg(repo, 'fixture');
    const head = '## Files\n- src/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';

    writeFileSync(join(repo, 'report.md'), head + '| no widgetThing anywhere | `widgetThing` | . | |\n');
    const skipped = await run(['scout', 'check', 'report.md'], repo);
    expect(skipped.out).not.toContain('matches its pattern');
    expect(skipped.out.endsWith('scout check passed\n')).toBe(true);
    expect(skipped.code).toBe(0);

    writeFileSync(join(repo, 'report.md'), head + '| no widgetThing in the skills | `widgetThing` | `.claude/` | |\n');
    const only = await run(['scout', 'check', 'report.md'], repo);
    expect(only.code).toBe(1);
    expect(only.out).toContain('its folders cover no tracked file');

    // product code is still searched
    writeFiles(repo, { 'src/b.ts': 'widgetThing();\n' });
    commitMsg(repo, 'second');
    writeFileSync(join(repo, 'report.md'), head + '| no widgetThing anywhere | `widgetThing` | . | |\n');
    const found = await run(['scout', 'check', 'report.md'], repo);
    expect(found.code).toBe(1);
    expect(found.out).toContain('src/b.ts:1 matches its pattern outside its allowed hits');
    expect(found.out).not.toContain('.claude/');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// Phase 08.4 UAT gap 1: the reply form `/accord-onboard`'s scan.md tells a settings scout to write must pass the real command, and the command stays strict for every other scout.
it('risk:parsing the example reply scan.md shows a settings scout passes accord scout check on a repository (D-07)', async () => {
  const repo = makeEmptyRepo();
  try {
    const example = /```markdown\n([\s\S]*?)\n```/.exec(renderSkill('onboard/scan.md' as SkillKey))?.[1];
    expect(example, 'scan.md shows no example reply in a markdown fence').toBeDefined();
    const cited = parseScoutReport(example ?? '').citations;
    expect(cited.length).toBeGreaterThan(0);
    const longest = new Map<string, number>();
    for (const c of cited) longest.set(c.path, Math.max(longest.get(c.path) ?? 0, ...c.numbers));
    const files: Record<string, string> = { 'accord/config.yml': CONFIG };
    for (const [path, n] of longest) files[path] = 'line\n'.repeat(n);
    writeFiles(repo, files);
    commitMsg(repo, 'fixture');
    writeFileSync(join(repo, 'report.md'), example ?? '');

    const passing = await run(['scout', 'check', 'report.md'], repo);
    expect(passing.out).not.toContain('fail:');
    expect(passing.out.endsWith('scout check passed\n')).toBe(true);
    expect(passing.code).toBe(0);

    // the same reply with an Absent row that is no regular expression still fails
    writeFileSync(join(repo, 'report.md'), (example ?? '') + '\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n| no caller | `run(` | . | |\n');
    const failing = await run(['scout', 'check', 'report.md'], repo);
    expect(failing.code).toBe(1);
    expect(failing.out).toContain('its pattern is not a valid JavaScript regular expression');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// Phase 08.4 security T-08.4-27: a scout reply's `## Absent` pattern was compiled and run over every tracked line with no bound, so
// `([a-z]*)*!` over one 60-letter line hung the command (killed at 20 s). A pattern that is not provably cheap is now refused as a
// failure that names the row, and never run.
it('risk:security a catastrophic Absent pattern over a long tracked line is refused at once with the row named, not run (D-07)', { timeout: 30_000 }, async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyzabcdefgh\n' });
    commitMsg(repo, 'fixture');
    writeFileSync(
      join(repo, 'report.md'),
      '## Files\n- src/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n| no bang anywhere | `([a-z]*)*!` | `src/` | |\n| no needle anywhere | `needle` | `src/` | |\n',
    );
    // a child process with a time limit: a catastrophic pattern would freeze this test's own process and never return
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
    const started = Date.now();
    const out = await new Promise<{ code: number | null; stdout: string; killed: boolean }>((resolve) => {
      execFile(process.execPath, [cli, 'scout', 'check', 'report.md'], { cwd: repo, timeout: 10_000, encoding: 'utf8' }, (err, stdout) => {
        resolve({ code: err === null ? 0 : ((err as { code?: number }).code ?? null), stdout, killed: err !== null && (err as { killed?: boolean }).killed === true });
      });
    });
    expect(out.killed, 'the command was killed at the time limit: the pattern ran').toBe(false);
    expect(Date.now() - started).toBeLessThan(8000);
    expect(out.code).toBe(1);
    expect(out.stdout).toContain('absent claim "no bang anywhere"');
    expect(out.stdout).toContain('its pattern is refused: a quantifier sits inside a quantified group');
    // the refusal is that row's alone: the next row still ran and found nothing
    expect(out.stdout).not.toContain('no needle anywhere');
  } finally {
    cleanup(repo);
  }
});

it('risk:security a nested quantifier, an overlapping alternation and a backreference in an Absent row each fail the command with the row named (D-07)', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'one line\n' });
    commitMsg(repo, 'fixture');
    const rows = [
      ['nested', '(a+)+'],
      ['overlap', '(a|aa)+'],
      ['backref', String.raw`(a)\1`],
    ];
    const head = '## Files\n- src/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';
    writeFileSync(join(repo, 'report.md'), head + rows.map(([name, pattern]) => '| ' + name + ' | `' + pattern.replace(/\|/g, '\\|') + '` | `src/` | |').join('\n') + '\n');
    const result = await run(['scout', 'check', 'report.md'], repo);
    expect(result.code).toBe(1);
    for (const [name] of rows) expect(result.out).toContain('absent claim "' + name + '"');
    expect(result.out.split('its pattern is refused: ').length - 1).toBe(rows.length);
    expect(result.out).not.toContain('scout check passed');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// Phase 10 live check, "the check's false failures": an absent claim about a folder git tracks no file under (BUG-LN-28: `.agents/`) and `## Files` bullets that
// are not paths (`Tests:` labels, comma-joined line numbers, several paths in one bullet; BUG-LN-27) failed the check for form, not facts.
it('risk:regression an absent claim about a folder git tracks no file under holds, and one about a folder with tracked files is still searched or refused', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'widgetThing();\n',
      '.claude/skills/x/SKILL.md': 'call widgetThing here\n',
    });
    commitMsg(repo, 'fixture');
    writeFiles(repo, { '.agents/skills/x/SKILL.md': 'call widgetThing here\n' });
    const head = '## Files\n- src/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';

    writeFileSync(join(repo, 'report.md'), head + '| no .agents copy | `widgetThing` | `.agents/` | none |\n');
    const untracked = await run(['scout', 'check', 'report.md'], repo);
    expect(untracked.out).toContain('note: absent claim "no .agents copy" (row 7): git tracks no file under .agents/, so the claim holds with nothing searched\n');
    expect(untracked.out.endsWith('scout check passed\n')).toBe(true);
    expect(untracked.code).toBe(0);

    // a folder whose tracked files are all left out of the search (rendered agent text) is still refused
    writeFileSync(join(repo, 'report.md'), head + '| no widgetThing in the skills | `widgetThing` | `.claude/` | none |\n');
    const rendered = await run(['scout', 'check', 'report.md'], repo);
    expect(rendered.code).toBe(1);
    expect(rendered.out).toContain('its folders cover no tracked file');

    // a folder with tracked files is searched, and a hit still fails the claim
    writeFileSync(join(repo, 'report.md'), head + '| no widgetThing in src | `widgetThing` | `src/` | none |\n');
    const tracked = await run(['scout', 'check', 'report.md'], repo);
    expect(tracked.code).toBe(1);
    expect(tracked.out).toContain('src/b.ts:1 matches its pattern outside its allowed hits');
    expect(tracked.out).not.toContain('note:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ## Files bullet that is not a path is not read as one, and a wrong path or a bare name of two files still fails', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'src/a.ts': 'export const a = 1;\nexport const b = 2;\n',
      'src/b.ts': 'export const b = 1;\n',
      'src/c.ts': 'export const c = 1;\n',
      'x/gate.ts': 'export const x = 1;\n',
      'y/gate.ts': 'export const y = 1;\n',
      'x/Makefile': 'all:\n',
      'y/Makefile': 'all:\n',
    });
    commitMsg(repo, 'fixture');
    const report = [
      '## Files',
      '- Tests:',
      '  - `src/a.ts:1, 2` and `src/b.ts:1` cover the cap',
      '- `src/c.ts`, `src/a.ts` — two files on one bullet',
      '- `src/b.ts:1`, then prose',
      '- A search of src found nothing more',
      '',
    ].join('\n');
    writeFileSync(join(repo, 'report.md'), report);
    const labels = await run(['scout', 'check', 'report.md'], repo);
    expect(labels.out).not.toContain('fail:');
    expect(labels.out).toContain('note: ## Files bullet Tests is not a path: it has no / or . and git tracks no file of that name, so it is not counted\n');
    expect(labels.out).toContain('note: ## Files bullet A is not a path');
    expect(labels.out).toContain('expected files: 3 (src/a.ts, src/b.ts, src/c.ts)');
    expect(labels.out.endsWith('scout check passed\n')).toBe(true);
    expect(labels.code).toBe(0);

    // a wrong path still fails, with line numbers and on the second path of a bullet
    writeFileSync(join(repo, 'report.md'), '## Files\n- `src/missing.ts:3, 4` — gone\n- `src/a.ts`, `src/zz.ts` — two\n');
    const wrong = await run(['scout', 'check', 'report.md'], repo);
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain('fail: ## Files lists src/missing.ts, which git does not track');
    expect(wrong.out).toContain('fail: ## Files lists src/zz.ts, which git does not track');

    // a bare file name that matches two files is still a failure: the scout must cite the full path
    writeFileSync(join(repo, 'report.md'), '## Files\n- gate.ts\n- Makefile\n');
    const bare = await run(['scout', 'check', 'report.md'], repo);
    expect(bare.code).toBe(1);
    expect(bare.out).toContain('fail: ## Files lists gate.ts, which git does not track');
    expect(bare.out).toContain('fail: ## Files lists Makefile, which git does not track');
    expect(bare.out).not.toContain('note:');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// PR #459 review: an absent claim holds with nothing searched only when every folder of its row is a folder on disk that git tracks no file under (the
// `.agents/` case); a wrong folder, a glob, a missing path, a folder in another letter case or another repository's folder keeps the old failure.
it('risk:security an absent claim about a wrong, missing, globbed, miscased or other-repository folder still fails; only a folder on disk git tracks nothing under holds', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/auth/a.ts': 'callX();\n' });
    commitMsg(repo, 'fixture');
    writeFiles(repo, { '.agents/skills/x/SKILL.md': 'callX();\n' });
    const head = '## Files\n- src/auth/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';
    for (const folder of ['`src/auht/`', '`packages/*/src/`', '`src/missing.ts`', '`src/AUTH/`', '`web:src/`', '`.cursor/`', '`.agents/`, `src/auht/`']) {
      writeFileSync(join(repo, 'report.md'), head + '| no callX | `callX` | ' + folder + ' | none |\n');
      const wrong = await run(['scout', 'check', 'report.md'], repo);
      expect(wrong.code, folder + '\n' + wrong.out).toBe(1);
      expect(wrong.out, folder).toMatch(/fail: absent claim "no callX" \(row 7\): (its folders cover no tracked file|\S+ is no folder on disk, so nothing was searched)/);
      expect(wrong.out, folder).not.toContain('note:');
    }
    writeFileSync(join(repo, 'report.md'), head + '| no callX | `callX` | `.agents/` | none |\n');
    const held = await run(['scout', 'check', 'report.md'], repo);
    expect(held.code, held.out).toBe(0);
    expect(held.out).toContain('git tracks no file under .agents/, so the claim holds with nothing searched');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// PR #459 review: a bullet that opens with a label keeps the paths written after it, and a lone extensionless word is still read as a path.
it('risk:regression a label bullet still checks the paths after the label, and a lone word or a miscased name of a tracked file still fails', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'export const a = 1;\n', 'Makefile': 'all:\n', 'README.md': '# r\n', 'Dockerfile': 'FROM x\n' });
    commitMsg(repo, 'fixture');
    for (const bullet of ['- Tests: `packages/cli/test/missing.test.ts`', '- Updated `src/zz.ts`', '- `Tests`: `src/zz.ts`']) {
      writeFileSync(join(repo, 'report.md'), '## Files\n- src/a.ts\n' + bullet + '\n');
      const wrong = await run(['scout', 'check', 'report.md'], repo);
      expect(wrong.code, bullet + '\n' + wrong.out).toBe(1);
      expect(wrong.out, bullet).toMatch(/fail: ## Files lists (packages\/cli\/test\/missing\.test\.ts|src\/zz\.ts), which git does not track/);
    }
    writeFileSync(join(repo, 'report.md'), '## Files\n- Updated `src/a.ts` and its test\n- Tests:\n');
    const right = await run(['scout', 'check', 'report.md'], repo);
    expect(right.code, right.out).toBe(0);
    expect(right.out).toContain('expected files: 1 (src/a.ts)');

    for (const bullet of ['- Dockerfle', '- Makefle', '- README', '- makefile', '- makefile — the build']) {
      writeFileSync(join(repo, 'report.md'), '## Files\n- src/a.ts\n' + bullet + '\n');
      const lone = await run(['scout', 'check', 'report.md'], repo);
      expect(lone.code, bullet + '\n' + lone.out).toBe(1);
      expect(lone.out, bullet).toContain('which git does not track');
      expect(lone.out, bullet).not.toContain('note:');
    }
  } finally {
    cleanup(repo);
  }
}, 120_000);

// PR #459 follow-up: the BUG-LN-28 row (an absent claim about `.agents/`, a folder that does not exist) fails, but its failure line names the folder that is no folder on disk and
// says how the scout fixes it alone on a retry; the fix it names (the fact under ## Facts) passes. A folder that exists keeps the old text.
it('risk:regression an absent row about a folder that is not on disk names that folder and the fix, and the fix it names passes', async () => {
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'src/a.ts': 'export const a = 1;\n', '.claude/skills/x/SKILL.md': 'copy here\n' });
    commitMsg(repo, 'fixture');
    const head = '## Files\n- src/a.ts\n\n## Absent\n| Claim | Pattern | Folders | Allowed hits |\n|---|---|---|---|\n';
    writeFileSync(join(repo, 'report.md'), head + '| no .agents copy of lane-s.md | `copy` | `.agents/` | none |\n');
    const missing = await run(['scout', 'check', 'report.md'], repo);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain(
      'fail: absent claim "no .agents copy of lane-s.md" (row 7): .agents/ is no folder on disk, so nothing was searched; check the folder name, or state that the folder does not exist under ## Facts instead of an Absent row\n',
    );

    // the fix the line names: the fact under ## Facts, with no Absent row
    writeFileSync(join(repo, 'report.md'), '## Files\n- src/a.ts\n\n## Facts\n- `.agents/` does not exist, so it holds no copy of lane-s.md\n');
    const fixed = await run(['scout', 'check', 'report.md'], repo);
    expect(fixed.code, fixed.out).toBe(0);

    // a folder that exists (its tracked files all left out of the search) keeps the old text
    writeFileSync(join(repo, 'report.md'), head + '| no copy in the skills | `copy` | `.claude/` | none |\n');
    const rendered = await run(['scout', 'check', 'report.md'], repo);
    expect(rendered.code).toBe(1);
    expect(rendered.out).toContain('(row 7): its folders cover no tracked file\n');
    expect(rendered.out).not.toContain('no folder on disk');
  } finally {
    cleanup(repo);
  }
}, 120_000);
