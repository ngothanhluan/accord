// ST-LN-36 (05-04): `accord review-package` prints `## Security triggers`, in lane M and lane S, from the default patterns.
import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claimedUnder, cleanup, commitMsg, gitRun, makeEmptyRepo, mergeMsg, run, writeFiles } from './helpers/repo.js';
import type { PackageFixture } from './helpers/review-package-fixtures.js';
import { fixtureTicket, PACKAGE_FIXTURES, packageFixture } from './helpers/review-package-fixtures.js';
import { DEFAULT_SECURITY, loadSnapshot, MAP_LAYOUTS, PACKAGE_RECORDS_FROM, parseSecurityFile, securityTriggers, triggerText } from '@accord-dev/accord-core';
import { defaultRefOf, loadFromFs } from '../src/load/fs.js';
import { packageDiff, roundOneBase } from '../src/load/package-diff.js';
import { CONFIG, LANE_S_BODY, laneTicket, PLAN } from '../../../test/helpers/lane.js';

// The package of a ticket claimed before PACKAGE_RECORDS_FROM is the default here: the CLI runs as 0.33.0, the release before the cut-off, so the fixture's config
// pin (the running release) is a claim before it, and a test of the new package claims at PACKAGE_RECORDS_FROM with claimedUnder.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.0' } };
});

const RUN_BASE = 'export const one = 1;\nexport const two = 2;\nexport const three = 3;\n';
const RUN_NEW = "export const one = 1;\nexport const two = 2;\nspawnSync('git', ['status']);\nexport const three = 3;\n";

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

const section = (out: string): string => {
  const at = out.indexOf('## Security triggers');
  const next = out.indexOf('\n## ', at + 1);
  return at < 0 ? '' : out.slice(at, next < 0 ? undefined : next).trimEnd();
};

it('risk:security review-package prints the security triggers of a change in lane M and lane S (ST-LN-36 36-ac-1)', async () => {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'accord/tickets/T-1.md': laneTicket('T-1'),
      'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
      'src/run.ts': RUN_BASE,
      'docs/notes.md': 'notes\n',
    });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');

    // lane M: the plan records the baseline
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/run.ts': RUN_NEW });
    commitMsg(repo, 'plan and spawn');
    const m = await run(['review-package', 'T-1'], repo);
    expect(m.err).toBe('');
    expect(m.code).toBe(0);
    expect(section(m.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    expect(m.out.indexOf('## Security triggers')).toBeLessThan(m.out.indexOf('## Stat'));

    // lane S: the base is the default branch
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/S-1');
    writeFiles(repo, { 'src/run.ts': RUN_NEW });
    commitMsg(repo, 'spawn');
    const s = await run(['review-package', 'S-1'], repo);
    expect(s.err).toBe('');
    expect(s.code).toBe(0);
    expect(section(s.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    expect(s.out.indexOf('## Security triggers')).toBeLessThan(s.out.indexOf('## Stat'));

    // a Markdown-only change matches nothing
    gitRun(repo, 'switch', '-q', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/S-2');
    writeFiles(repo, { 'accord/tickets/S-2.md': laneTicket('S-2', { lane: 'S', body: LANE_S_BODY }), 'docs/notes.md': 'notes\ntoken and spawnSync words\n' });
    commitMsg(repo, 'docs');
    const d = await run(['review-package', 'S-2'], repo);
    expect(d.err).toBe('');
    expect(section(d.out)).toBe('## Security triggers\n\n(none: no pattern matched)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// The text origin/main printed for each fixture before the section existed (recorded once from its build, plan 05-04), shas replaced by <sha>.
const BEFORE = fileURLToPath(new URL('./fixtures/review-package-before/', import.meta.url));
const shas = (text: string): string => text.replace(/\b[0-9a-f]{7,40}\b/g, '<sha>');
// Phase 8.1 G4a: the `## Slop` section that follows the security one is left out as well; review-package-slop.test.ts proves it.
// Phase 8.5 D-03, D-05 (08.5-06): the product blocks that follow `## Slop` (the ruleset, `## Epic`, `## Conventions`, `## Product files changed`) are left out too, first, because the slop
// pattern below expects a `## ` heading right after its section and the ruleset's heading is `# accord rules`; review-package-conventions.test.ts proves the blocks themselves.
// Phase 10 D-14 (10-ac-26): `## Rulings that name a file` follows `## Slop` and is left out as well; package-sections.test.ts proves it.
// Phase 10 10-ac-7r (release 0.24.0): `## Tests changed since the red-first task` follows `## Interface signs` for a lane M ticket claimed at or after 0.24.0 and is left out as well; its own test file proves it.
// Phase 10.1.1 D-18 (release 0.29.0): `## Team lenses` holding the built-in smell lens joins a lane M ticket claimed at or after 0.29.0 and is left out as well; smell-lens-text.test.ts and smell-lens-round.test.ts prove it.
const withoutSecurity = (text: string): string =>
  text
    .replace(/## Team lenses\n\n### Lens smell \(built in\)[\s\S]*?\n\n(?=## |# accord rules)/, '')
    .replace(/## Tests changed since the red-first task\n\n[^\n]*(?:\n[^\n#][^\n]*)*\n\n(?=## )/, '')
    .replace(/## Rulings that name a file\n\n[^\n]*(?:\n[^\n#][^\n]*)*\n\n(?=# accord rules)/, '')
    .replace(/# accord rules[\s\S]*?(?=## Stat\n)/, '')
    .replace(/## Security triggers\n\n[^\n]*(?:\n[^\n#][^\n]*)*\n\n(?=## )/, '')
    .replace(/## Slop\n\n[^\n]*(?:\n[^\n#][^\n]*)*\n\n(?=## )/, '');

it.each(PACKAGE_FIXTURES)(
  'risk:regression review-package is byte-identical apart from the security section and runs no new git command, %s (ST-LN-36 36-ac-1)',
  async (kind) => {
    const repo = packageFixture(kind);
    try {
      const first = await run(['review-package', fixtureTicket(kind)], repo);
      expect(first.err).toBe('');
      expect(first.code).toBe(0);
      expect(first.out).toContain('## Security triggers');
      expect(shas(withoutSecurity(first.out))).toBe(readFileSync(BEFORE + kind + '.txt', 'utf8'));
      // two runs on the same commit print the same bytes
      expect((await run(['review-package', fixtureTicket(kind)], repo)).out).toBe(first.out);
    } finally {
      cleanup(repo);
    }
  },
  120_000,
);

/** The package of HEAD of each fixture read through packageDiff, and the review-package text of it; `claim` is the pin the ticket was claimed under, else the fixture's own (0.33.0). */
async function printedAndRead(kind: PackageFixture, claim?: string) {
  const repo = packageFixture(kind);
  try {
    const id = fixtureTicket(kind);
    if (claim !== undefined) claimedUnder(repo, claim, id);
    const printed = (await run(['review-package', id], repo)).out;
    const base = roundOneBase(repo, loadSnapshot(loadFromFs(repo)), id);
    expect(base).toBeDefined();
    const pkg = packageDiff(repo, { base: base as string, head: 'HEAD', def: defaultRefOf(repo), allowPlainLog: false, parts: true, withoutRecords: true, mapLayout: MAP_LAYOUTS.none });
    return { printed, pkg };
  } finally {
    cleanup(repo);
  }
}

it.each(PACKAGE_FIXTURES)(
  'risk:regression packageDiff reads the package of HEAD as review-package prints it, %s (ST-LN-36 36-ac-1)',
  async (kind) => {
    const { printed, pkg } = await printedAndRead(kind);
    expect(pkg.excluded).toBe(kind === 'excluded');
    // a ticket claimed before PACKAGE_RECORDS_FROM keeps the whole diff
    expect(printed).toContain('## Diff\n\n' + pkg.diff);
    expect(printed).toContain('## Stat\n\n' + pkg.stat);
    expect(printed).toContain('## Commits\n\n' + pkg.commits);
    for (const path of pkg.changed) expect(pkg.diff).toContain(path);
  },
  120_000,
);

it.each(PACKAGE_FIXTURES)(
  'risk:regression a ticket claimed at the package records release is printed the diff without its ticket records, %s (#522)',
  async (kind) => {
    const { printed, pkg } = await printedAndRead(kind, PACKAGE_RECORDS_FROM);
    expect(pkg.shownDiff).toBeDefined();
    expect(pkg.shownDiff).not.toContain('accord/tickets/');
    expect(printed).toContain('## Diff\n\n' + pkg.shownDiff);
    expect(printed).toContain('## Stat\n\n' + pkg.stat);
    for (const path of pkg.changed) expect(pkg.diff).toContain(path);
  },
  120_000,
);

it('risk:regression packageDiff of an earlier head holds only the changes up to it and refuses a head that reads as an option (ST-LN-36 36-ac-1)', () => {
  const repo = packageFixture('lane-m');
  try {
    const base = roundOneBase(repo, loadSnapshot(loadFromFs(repo)), 'T-1') as string;
    const at = (head: string) => packageDiff(repo, { base, head, def: defaultRefOf(repo), allowPlainLog: false, mapLayout: MAP_LAYOUTS.none });
    expect(at('HEAD').changed).toEqual(['.github/workflows/ci.yml', 'accord/tickets/T-1/plan.md', 'docs/notes.md', 'src/a.ts', 'src/run.ts']);
    const earlier = at('HEAD~1');
    expect(earlier.changed).toEqual(['accord/tickets/T-1/plan.md', 'src/a.ts']);
    expect(earlier.diff).not.toContain('ci.yml');
    expect(() => at('--output=x')).toThrow('not a git ref');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// 05-05: the repository's own accord/product/security.md decides the triggers.
const OWN_FILE = [
  '# Security review',
  '',
  '## Patterns',
  '',
  '- infra: path infra/ — infrastructure',
  '',
  '## Checklist',
  '',
  '## Removed',
  '',
  '- Removed: secret-name — our design tokens are not secrets',
  '',
].join('\n');

it('risk:security review-package matches with the repository\'s security file (ST-LN-36 36-ac-1)', async () => {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
      'accord/product/security.md': OWN_FILE,
      'src/a.ts': 'export const a = 1;\n',
    });
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/S-1');
    writeFiles(repo, { 'infra/main.tf': 'resource "x" "y" {}\n', 'src/a.ts': 'export const a = 1;\nexport const token = "x";\n' });
    commitMsg(repo, 'infra and a token');
    const out = await run(['review-package', 'S-1'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(section(out.out)).toBe('## Security triggers\n\ninfra/main.tf: infra (infrastructure)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:parsing review-package says when lines of the security file were not read (ST-LN-36 36-ac-1)', async () => {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
      'accord/product/security.md': OWN_FILE.replace('## Checklist', '- this is no pattern\n- glob: path src/*.ts — a glob\n\n## Checklist'),
      'src/run.ts': RUN_BASE,
    });
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/S-1');
    writeFiles(repo, { 'src/run.ts': RUN_NEW });
    commitMsg(repo, 'spawn');
    const out = await run(['review-package', 'S-1'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(section(out.out)).toBe(
      '## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)\n(accord/product/security.md: 2 lines not read; run accord lint)',
    );
  } finally {
    cleanup(repo);
  }
}, 120_000);

// ---- the security package (05-07 task 2) ----

const OTHER_BASE = 'export const o = 1;\n';

/** A lane M ticket on its own branch whose plan baseline is the base commit, with `change` as its one code commit. */
function laneM(change: Record<string, string>): { repo: string; base: string } {
  const repo = makeEmptyRepo();
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/run.ts': RUN_BASE, 'src/other.ts': OTHER_BASE, 'docs/notes.md': 'notes\n' });
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), ...change });
  commitMsg(repo, 'code');
  return { repo, base };
}

it('risk:security review-package --security prints the checklist, the triggers and the matched hunks (ST-LN-36 36-ac-3)', async () => {
  const hit = laneM({ 'src/run.ts': RUN_NEW, 'src/other.ts': 'export const o = 2;\n' });
  try {
    const before = gitRun(hit.repo, 'status', '--porcelain');
    const first = await run(['review-package', 'T-1', '--security'], hit.repo);
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toMatch(/^# Security package: T-1 \(/);
    expect(first.out).toContain('\nHead: ');
    const checklist = first.out.slice(first.out.indexOf('## Checklist'), first.out.indexOf('## Security triggers'));
    for (const id of ['injection', 'path-traversal', 'secrets', 'untrusted-input', 'ci-permissions', 'new-dependencies', 'hook-commands', 'authorisation']) {
      expect(checklist).toContain(`- ${id}: `);
    }
    expect(section(first.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    const hunks = first.out.slice(first.out.indexOf('## Matched hunks'));
    expect(hunks).toContain('diff --git a/src/run.ts b/src/run.ts');
    expect(hunks).toContain("+spawnSync('git', ['status']);");
    expect(hunks).not.toContain('src/other.ts');
    for (const heading of ['## Commits', '## Stat', '## Diff', '## Interface signs']) expect(first.out).not.toContain(heading);
    // two runs print the same bytes, and the command writes nothing
    expect((await run(['review-package', 'T-1', '--security'], hit.repo)).out).toBe(first.out);
    expect(gitRun(hit.repo, 'status', '--porcelain')).toBe(before);
  } finally {
    cleanup(hit.repo);
  }

  const none = laneM({ 'src/other.ts': 'export const o = 2;\n' });
  try {
    const out = await run(['review-package', 'T-1', '--security'], none.repo);
    expect(out.code).toBe(0);
    expect(section(out.out)).toBe('## Security triggers\n\n(none: no pattern matched)');
    expect(out.out.slice(out.out.indexOf('## Matched hunks'))).toBe('## Matched hunks\n\n(none: no pattern matched)\n');
  } finally {
    cleanup(none.repo);
  }

  // a new `.option(` is a public CLI surface: the README names it
  const readme = readFileSync(fileURLToPath(new URL('../../../README.md', import.meta.url)), 'utf8');
  expect(readme).toContain('accord review-package');
  expect(readme).toContain('--security');
}, 120_000);

it('risk:security review-package --security --round prints the package of a recorded round (ST-LN-36 36-ac-3)', async () => {
  const m = laneM({ 'src/run.ts': RUN_NEW });
  try {
    const c1 = gitRun(m.repo, 'rev-parse', 'HEAD').trim();
    writeFiles(m.repo, { 'docs/notes.md': 'notes\nmore\n' });
    const c2 = commitMsg(m.repo, 'fix');
    const rounds = `Round record: 2\n\n## Round 1 head ${c1}\n\nNo findings\nSecurity: lens security ran\n\n## Round 2 head ${c2}\n\nNo findings\nSecurity: no pattern matched\n\n## Round 3 head ${c2} (final review)\n\nNo findings\n`;
    writeFiles(m.repo, { 'accord/tickets/T-1/review.md': rounds });
    commitMsg(m.repo, 'rounds');
    const one = await run(['review-package', 'T-1', '--security', '--round', '1'], m.repo);
    expect(one.err).toBe('');
    expect(one.code).toBe(0);
    expect(one.out).toMatch(/^# Security package: T-1 \(/);
    expect(one.out).toContain("+spawnSync('git', ['status']);");
    expect(section(one.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    const two = await run(['review-package', 'T-1', '--security', '--round', '2'], m.repo);
    expect(two.code).toBe(0);
    expect(two.out).not.toContain('spawnSync');
    expect(two.out.slice(two.out.indexOf('## Matched hunks'))).toBe('## Matched hunks\n\n(none: no pattern matched)\n');
    // a usage error: --round alone, a round that is not recorded, not a number, and a final review round (D-10)
    for (const args of [['--round', '1'], ['--security', '--round', '4'], ['--security', '--round', '0'], ['--security', '--round', 'x'], ['--security', '--round', '3']]) {
      const bad = await run(['review-package', 'T-1', ...args], m.repo);
      expect(bad.code, args.join(' ')).toBe(2);
      expect(bad.out, args.join(' ')).toBe('');
      expect(bad.err.length, args.join(' ')).toBeGreaterThan(10);
    }
  } finally {
    cleanup(m.repo);
  }
}, 120_000);

it('risk:parsing a changed file with a non-ASCII name is read as a spawn trigger with its line, not as a path git quoted (ST-LN-36 36-ac-1)', async () => {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    gitRun(repo, 'config', 'core.quotePath', 'true');
    writeFiles(repo, {
      'accord/config.yml': CONFIG,
      'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }),
      'src/café.ts': RUN_BASE,
    });
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/S-1');
    writeFiles(repo, { 'src/café.ts': RUN_NEW });
    commitMsg(repo, 'spawn in a file with an accent');
    const s = await run(['review-package', 'S-1'], repo);
    expect(s.err).toBe('');
    expect(section(s.out)).toBe('## Security triggers\n\nsrc/café.ts:3: spawn (process spawn)');
    const hunks = await run(['review-package', 'S-1', '--security'], repo);
    expect(hunks.out).toContain("+spawnSync('git', ['status']);");
    expect(hunks.out).not.toContain('cannot tell');
  } finally {
    cleanup(repo);
  }
}, 120_000);

// ---- fail closed when git hides or cuts a file's lines (post-phase review CR-01, WR-01) ----

const EVIL = 'const cp = require("child_process").execSync(x);\n';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), Buffer.from('IHDR spawn exec child_process')]);

/** A lane S ticket's repository on branch t/S-1, one commit past main: `files` as text, `bytes` as raw files. */
function laneSWith(files: Record<string, string>, bytes: Record<string, Buffer> = {}, config: string[][] = []): string {
  const repo = makeEmptyRepo();
  identity(repo);
  for (const [k, v] of config) gitRun(repo, 'config', k, v);
  writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY }), 'src/run.ts': RUN_BASE });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/S-1');
  writeFiles(repo, files);
  for (const [rel, data] of Object.entries(bytes)) writeFileSync(join(repo, ...rel.split('/')), data);
  commitMsg(repo, 'change');
  return repo;
}

it('risk:security a file a .gitattributes rule marks -diff is still scanned, and a real binary file is not (CR-01)', async () => {
  const repo = laneSWith({ '.gitattributes': '*.js -diff\n', 'evil.js': EVIL }, { 'logo.png': PNG });
  try {
    const out = await run(['review-package', 'S-1'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    const s = section(out.out);
    expect(s).toContain('evil.js:1: spawn (process spawn)');
    expect(s).toContain('.gitattributes: security-config');
    // the PNG holds the words spawn and child_process, but git sees a NUL: no content trigger for it
    expect(s).not.toContain('logo.png');
    // the reviewer reads the source of the hidden file, and the PNG stays a binary line
    expect(out.out).toContain('+const cp = require("child_process").execSync(x);');
    expect(out.out).toMatch(/Binary files \/dev\/null and b\/logo\.png differ/);
    const hunks = await run(['review-package', 'S-1', '--security'], repo);
    expect(hunks.out).toContain('+const cp = require("child_process").execSync(x);');
    expect(hunks.out).not.toContain('logo.png');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a changed shell line holding a NUL byte gets a trigger, never no pattern matched (8-ac-14)', async () => {
  // `ex`, a NUL byte, `ec evil`: git calls the file binary, the --text re-read keeps it a lone "Binary files differ" section (a NUL on a changed line)
  const repo = laneSWith({}, { 'run.sh': Buffer.from('ex\u0000ec evil\n') });
  try {
    const out = await run(['review-package', 'S-1'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    const s = section(out.out);
    expect(s).not.toContain('no pattern matched');
    expect(s).toContain('(cannot tell: run.sh: binary file, its lines were not scanned)');
    const hunks = await run(['review-package', 'S-1', '--security'], repo);
    expect(hunks.out).toContain('(cannot tell: run.sh: binary file, its lines were not scanned)');
    expect(hunks.out).not.toContain('no pattern matched');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security a -diff file is scanned in a package that leaves out a merge from the default branch too (CR-01)', () => {
  const repo = laneSWith({ '.gitattributes': '*.js -diff\n', 'evil.js': EVIL }, { 'logo.png': PNG });
  try {
    const base = gitRun(repo, 'rev-parse', 'main').trim();
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'docs/notes.md': 'notes\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'switch', '-q', 't/S-1');
    mergeMsg(repo, 'main', 'merge main');
    writeFiles(repo, { 'evil2.js': EVIL.replace('execSync', 'execFileSync') });
    commitMsg(repo, 'fix after the merge');
    const pkg = packageDiff(repo, { base, head: 'HEAD', def: defaultRefOf(repo), allowPlainLog: false, mapLayout: MAP_LAYOUTS.none });
    expect(pkg.excluded).toBe(true);
    const found = securityTriggers(DEFAULT_SECURITY, pkg.diff, pkg.changed, { generated: [] }).map(triggerText);
    expect(found).toContain('evil.js:1: spawn (process spawn)');
    expect(found).toContain('evil2.js:1: spawn (process spawn)');
    expect(found.filter((t) => t.startsWith('logo.png'))).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it.each([
  ['diff.noprefix', [['diff.noprefix', 'true']]],
  ['diff.srcPrefix and diff.dstPrefix', [['diff.srcPrefix', 'old/'], ['diff.dstPrefix', 'new/']]],
])('risk:git-config the package diff and its triggers do not depend on %s (WR-01)', async (_name, config) => {
  const repo = laneSWith({ 'src/run.ts': RUN_NEW, '.gitattributes': '*.js -diff\n', 'evil.js': EVIL }, {}, config);
  try {
    const out = await run(['review-package', 'S-1'], repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    const s = section(out.out);
    expect(s).not.toContain('cannot tell');
    expect(s).toContain('src/run.ts:3: spawn (process spawn)');
    expect(s).toContain('evil.js:1: spawn (process spawn)');
    expect(out.out).toContain('diff --git a/src/run.ts b/src/run.ts');
    // the package that leaves out a merge from the default branch reads git log -p, which takes the same options
    const base = gitRun(repo, 'rev-parse', 'main').trim();
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'docs/notes.md': 'notes\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'switch', '-q', 't/S-1');
    mergeMsg(repo, 'main', 'merge main');
    writeFiles(repo, { 'src/run.ts': RUN_NEW + 'fork();\n' });
    commitMsg(repo, 'fix after the merge');
    const pkg = packageDiff(repo, { base, head: 'HEAD', def: defaultRefOf(repo), allowPlainLog: false, mapLayout: MAP_LAYOUTS.none });
    expect(pkg.excluded).toBe(true);
    const found = securityTriggers(DEFAULT_SECURITY, pkg.diff, pkg.changed, { generated: [] }).map(triggerText);
    expect(found.filter((t) => t.includes('cannot tell'))).toEqual([]);
    expect(found).toContain('evil.js:1: spawn (process spawn)');
    expect(found).toContain('src/run.ts:5: spawn (process spawn)');
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:security review-package --security --round reads a lone (final review) round, which the record rule asks like any round (WR-03)', async () => {
  const m = laneM({ 'src/run.ts': RUN_NEW });
  try {
    const c1 = gitRun(m.repo, 'rev-parse', 'HEAD').trim();
    writeFiles(m.repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${c1} (final review)\n\nNo findings\n` });
    commitMsg(m.repo, 'rounds');
    const out = await run(['review-package', 'T-1', '--security', '--round', '1'], m.repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(section(out.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
  } finally {
    cleanup(m.repo);
  }
}, 120_000);

it('risk:resource a -diff file whose text is over the buffer is left as its binary line with a trigger of its own, and the other files are still read (CR-01)', () => {
  const big = 'const filler = 1;\n'.repeat(400);
  const repo = laneSWith({ '.gitattributes': '*.js -diff\n', 'big.js': big, 'small.js': EVIL });
  try {
    for (const excluded of [false, true]) {
      const base = gitRun(repo, 'rev-parse', 'main').trim();
      if (excluded) {
        gitRun(repo, 'switch', '-q', 'main');
        writeFiles(repo, { 'docs/notes.md': 'notes\n' });
        commitMsg(repo, 'main moves');
        gitRun(repo, 'switch', '-q', 't/S-1');
        mergeMsg(repo, 'main', 'merge main');
      }
      // a small text buffer stands for the 64 MiB one; the other git reads keep theirs
      const pkg = packageDiff(repo, { base, head: 'HEAD', def: defaultRefOf(repo), allowPlainLog: false, textLimit: 2048, mapLayout: MAP_LAYOUTS.none });
      expect(pkg.excluded).toBe(excluded);
      expect(pkg.unread).toEqual(['big.js']);
      expect(pkg.diff).toMatch(/Binary files \/dev\/null and b\/big\.js differ/);
      expect(pkg.diff).not.toContain('const filler');
      const found = securityTriggers(DEFAULT_SECURITY, pkg.diff, pkg.changed, { generated: [], unreadable: pkg.unread }).map(triggerText);
      expect(found).toContain('small.js:1: spawn (process spawn)');
      expect(found.filter((t) => t.includes('big.js'))).toEqual(['(cannot tell: big.js: too large to read as text, so its lines were not scanned)']);
    }
    // with the real buffer nothing is unread
    const whole = packageDiff(repo, { base: gitRun(repo, 'rev-parse', 'main~1').trim(), head: 'HEAD', def: defaultRefOf(repo), allowPlainLog: false, mapLayout: MAP_LAYOUTS.none });
    expect(whole.unread).toBeUndefined();
  } finally {
    cleanup(repo);
  }
}, 120_000);

// 8-ac-3 (D-09): a hostile line of 40 `a` then `!` and a line of 100,000 characters end `accord review-package` promptly. The two team patterns below back-track on such a line, so the
// read refuses both (neither is in force); the line over 1000 characters is cut, listed as a trigger that says so, and its hunk is printed once.
const SLOW_FILE = ['# Security review', '', '## Patterns', '', '- slow: line /(a+)+$/ — x', '- overlap: line /(a|a)*$/ — y', ''].join('\n');
const HOSTILE = `${'a'.repeat(40)}!\n${'a'.repeat(100_000)}!\n`;

it('risk:resource accord review-package ends promptly on 40 a then ! and on a 100,000-character line (8-ac-3)', async () => {
  // the read refuses both patterns first, so a guard regression fails here before any slow scan can run
  expect(parseSecurityFile(SLOW_FILE).problems.map((p) => p.line)).toEqual([5, 6]);
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'accord/product/security.md': SLOW_FILE, 'src/run.ts': RUN_BASE });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/hostile.ts': HOSTILE });
    commitMsg(repo, 'hostile lines');
    const cut = 'src/hostile.ts:2: (cannot tell: line longer than 1000 characters, not fully scanned)';
    const started = performance.now();
    const listed = await run(['review-package', 'T-1'], repo);
    expect(listed.err).toBe('');
    expect(listed.code).toBe(0);
    expect(section(listed.out)).toContain(cut);
    expect(section(listed.out)).toContain('2 lines not read');
    const hunks = await run(['review-package', 'T-1', '--security'], repo);
    expect(hunks.err).toBe('');
    expect(hunks.code).toBe(0);
    expect(section(hunks.out)).toContain(cut);
    expect(hunks.out.split('diff --git a/src/hostile.ts b/src/hostile.ts')).toHaveLength(2);
    expect(performance.now() - started).toBeLessThan(120_000);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a copy setting of the reader changes no trigger: a plain copy of a harmless file gives none with diff.renames copies, true or false', async () => {
  const repo = makeEmptyRepo();
  try {
    identity(repo);
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/a.ts': RUN_BASE });
    const base = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    // git looks for the source of a copy among the changed files, so the same commit changes the original
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/a.ts': RUN_BASE + 'export const four = 4;\n', 'src/b.ts': RUN_BASE });
    commitMsg(repo, 'copy');
    for (const value of ['copies', 'true', 'false']) {
      gitRun(repo, 'config', 'diff.renames', value);
      const out = await run(['review-package', 'T-1'], repo);
      expect(out.err, value).toBe('');
      expect(section(out.out), value).toBe('## Security triggers\n\n(none: no pattern matched)');
    }
  } finally {
    cleanup(repo);
  }
}, 180_000);

// The final review and its security review: from 0.40.0 a final review whose change since the previous round matches a pattern needs one, so its package says so before `accord gate done` refuses.

/** A lane M ticket T-1 claimed under `claim`: the plan's baseline, one harmless change recorded as round 1 (unless `rounds` is false), then `fix`, not yet recorded. */
function beforeFinal(claim: string, fix: Record<string, string>, rounds = true): { repo: string; base: string; c1: string } {
  const repo = makeEmptyRepo();
  identity(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG.replace(/accord: "[^"]*"/, `accord: "${claim}"`), 'accord/tickets/T-1.md': laneTicket('T-1'), 'src/run.ts': RUN_BASE, 'src/plain.ts': 'export const a = 0;\n' });
  commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  commitMsg(repo, 'claim: T-1', undefined, true);
  // the pin goes back to the running release in a commit of its own, before the baseline, so the config change is in no package
  writeFiles(repo, { 'accord/config.yml': CONFIG });
  const base = commitMsg(repo, 'pin', undefined, true);
  writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base), 'src/plain.ts': 'export const a = 1;\n' });
  const c1 = commitMsg(repo, 'code');
  if (rounds) {
    writeFiles(repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${c1}\n\nNo findings\nSecurity: no pattern matched\n` });
    commitMsg(repo, 'round 1');
  }
  writeFiles(repo, fix);
  commitMsg(repo, 'fix');
  return { repo, base, c1 };
}

const RISKY = { 'src/run.ts': RUN_NEW };
const HARMLESS = { 'src/plain.ts': 'export const a = 2;\n' };
const ASKS = 'accord review-package T-1 --security';
const FINAL_LINE =
  'security review: the change since round 1 matches the security list (src/run.ts:3: spawn (process spawn)), so before this final review is recorded run accord review-package T-1 --security ' +
  "and dispatch accord-reviewer with lens security on it; record its reply after the final review's, with accord record round T-1 <reply> --lens security --append";

it('risk:security the package of a final review whose last fix is risky asks for the security review first, and prints nothing new otherwise', async () => {
  const risky = beforeFinal('0.40.0', RISKY);
  const quiet = [beforeFinal('0.40.0', HARMLESS), beforeFinal('0.39.0', RISKY), beforeFinal('0.40.0', RISKY, false)];
  try {
    const printed = await run(['review-package', 'T-1', '--base', risky.base], risky.repo);
    expect(printed.err).toBe('');
    expect(printed.code).toBe(0);
    expect(printed.out.split('\n').filter((l) => l === FINAL_LINE)).toHaveLength(1);
    expect(printed.out.indexOf('## Security triggers')).toBeLessThan(printed.out.indexOf(FINAL_LINE));
    // with --out the line is in the file and on the terminal too
    const written = await run(['review-package', 'T-1', '--base', risky.base, '--out', 'final.md'], risky.repo);
    expect(written.out.split('\n')).toContain(FINAL_LINE);
    expect(written.out.indexOf('final reviewer: ')).toBeLessThan(written.out.indexOf(FINAL_LINE));
    expect(readFileSync(join(risky.repo, '.accord-reports', 'T-1', 'final.md'), 'utf8').split('\n')).toContain(FINAL_LINE);
    // a fix round's package is not the final review's
    expect((await run(['review-package', 'T-1'], risky.repo)).out).not.toContain(ASKS);

    for (const [k, box] of quiet.entries()) {
      const out = await run(['review-package', 'T-1', '--base', box.base, '--out', 'final.md'], box.repo);
      expect(out.err, String(k)).toBe('');
      expect(out.out + readFileSync(join(box.repo, '.accord-reports', 'T-1', 'final.md'), 'utf8'), String(k)).not.toContain(ASKS);
    }
  } finally {
    for (const box of [risky, ...quiet]) cleanup(box.repo);
  }
}, 180_000);

it('risk:security the package of a final review says so when the change since the last round cannot be read', async () => {
  const box = beforeFinal('0.40.0', HARMLESS);
  try {
    // a recorded head that names no commit of this repository, as a rebase leaves it: git cannot diff from it
    writeFiles(box.repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${'f'.repeat(40)}\n\nNo findings\nSecurity: no pattern matched\n` });
    commitMsg(box.repo, 'a head git cannot diff from');
    const out = await run(['review-package', 'T-1', '--base', box.base], box.repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(out.out).toContain('security review: the change since round 1 could not be read for security patterns (git failed reading the package of the round: ');
    expect(out.out).toContain(ASKS);
  } finally {
    cleanup(box.repo);
  }
}, 180_000);

it('risk:regression the command the final review prints reads exactly the change since the last round, before the final review is recorded', async () => {
  const box = beforeFinal('0.40.0', RISKY);
  try {
    const out = await run(['review-package', 'T-1', '--security'], box.repo);
    expect(out.err).toBe('');
    expect(out.code).toBe(0);
    expect(out.out.split('\n')[0]).toBe(`# Security package: T-1 (${box.c1}...HEAD)`);
    expect(section(out.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    expect(out.out).not.toContain('src/plain.ts');
  } finally {
    cleanup(box.repo);
  }
}, 120_000);

it('risk:regression --security --round prints a recorded final review that is not exempt, and says why it refuses an exempt one', async () => {
  const boxes = { risky: beforeFinal('0.40.0', RISKY), harmless: beforeFinal('0.40.0', HARMLESS), old: beforeFinal('0.39.0', RISKY) };
  const asked = async (box: { repo: string; c1: string }) => {
    const fix = gitRun(box.repo, 'rev-parse', 'HEAD').trim();
    writeFiles(box.repo, { 'accord/tickets/T-1/review.md': `Round record: 2\n\n## Round 1 head ${box.c1}\n\nNo findings\nSecurity: no pattern matched\n\n## Round 2 head ${fix} (final review)\n\nNo findings\n` });
    commitMsg(box.repo, 'final review');
    return run(['review-package', 'T-1', '--security', '--round', '2'], box.repo);
  };
  try {
    const risky = await asked(boxes.risky);
    expect(risky.err).toBe('');
    expect(risky.code).toBe(0);
    expect(section(risky.out)).toBe('## Security triggers\n\nsrc/run.ts:3: spawn (process spawn)');
    const harmless = await asked(boxes.harmless);
    expect(harmless.code).toBe(2);
    expect(harmless.err).toContain('--round 2 is a (final review) round that follows a round of its stretch, and the change since the previous round matches no security pattern, so it needs no security review');
    const old = await asked(boxes.old);
    expect(old.code).toBe(2);
    expect(old.err).toContain('--round 2 is a (final review) round that follows a round of its stretch, which has no security package of its own; its fix is reviewed at the re-review round after it');
  } finally {
    for (const box of Object.values(boxes)) cleanup(box.repo);
  }
}, 180_000);
