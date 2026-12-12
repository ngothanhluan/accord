// `accord lint` reports a malformed cycle file (`accord/cycles/<name>.md`) before any view or close reads it: each finding names the file, the line where it can and the fix.
import { describe, expect, it } from 'vitest';
import { cyclesOf, lintSnapshot, loadSnapshot, parseCycle } from '../src/index.js';

const RULE = 'lint.cycle-file';

/** An epic with a `## Done when` line, as a goal of a cycle is. */
const epic = (id: string, done = 'The team can ship the export.', type = 'epic'): string =>
  ['---', `id: "${id}"`, 'title: "Export"', `type: ${type}`, 'status: open', 'lane: S', '---', '', '## Understood', 'Export for everyone.', '', '## Done when', done, ''].join('\n');

/** A cycle file with the given frontmatter lines (name, start, end and goals unless the caller replaces them) and body. */
const cycle = (name: string, frontmatter: string[] | undefined = undefined, body = ''): Record<string, string> => ({
  [`accord/cycles/${name}.md`]: ['---', ...(frontmatter ?? [`name: ${name}`, 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]']), '---', '', body].join('\n'),
});

const repo = (files: Record<string, string>) => loadSnapshot({ files: { 'accord/tickets/E-1.md': epic('E-1'), ...files }, tree: Object.keys({ 'accord/tickets/E-1.md': '', ...files }) });
const findings = (files: Record<string, string>) => lintSnapshot(repo(files)).findings.filter((f) => f.rule === RULE);

describe('lint.cycle-file', () => {
  it('risk:parsing a well-formed cycle file whose goal epic has a Done when line gives no finding, and a repository with no cycle folder is unchanged', () => {
    expect(findings(cycle('w50'))).toEqual([]);
    const without = lintSnapshot(loadSnapshot({ files: { 'accord/tickets/E-1.md': epic('E-1') }, tree: ['accord/tickets/E-1.md'] }));
    expect(without.findings.filter((f) => f.rule === RULE)).toEqual([]);
    expect(lintSnapshot(repo(cycle('w50'))).findings.filter((f) => f.rule !== RULE)).toEqual(without.findings);
  });

  it('risk:parsing a cycle file with a key outside name, start, end and goals is one error naming the file, the line of the key and the four keys', () => {
    const found = findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]', 'owner: x']));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rule: RULE, level: 'error', file: 'accord/cycles/w50.md', line: 6 });
    for (const word of ['owner', 'name', 'start', 'end', 'goals']) expect(found[0].reason).toContain(word);
  });
});

/** A repository holding the given extra files (cycle files, tickets, other paths), the paths in `tree` that are not files, and no epic E-1 unless the caller gives one. */
const bare = (files: Record<string, string>, tree: string[] = []) => loadSnapshot({ files, tree: [...Object.keys(files), ...tree] });
const bareFindings = (files: Record<string, string>, tree: string[] = []) => lintSnapshot(bare(files, tree)).findings.filter((f) => f.rule === RULE);

describe('lint.cycle-file: the frontmatter', () => {
  it('risk:parsing a missing key, a day that does not exist, a day not written YYYY-MM-DD and an end before the start each give one finding with the line of the key', () => {
    const missing = findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'goals: [E-1]']));
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ file: 'accord/cycles/w50.md', line: 2 });
    expect(missing[0].reason).toContain('end');

    const noDay = findings(cycle('w50', ['name: w50', 'start: 2026-02-30', 'end: 2026-12-18', 'goals: [E-1]']));
    expect(noDay).toHaveLength(1);
    expect(noDay[0]).toMatchObject({ level: 'error', line: 3 });
    expect(noDay[0].reason).toContain('start');
    expect(noDay[0].reason).toContain('2026-02-30');

    const shortDay = findings(cycle('w50', ['name: w50', 'start: 2026-12-7', 'end: 2026-12-18', 'goals: [E-1]']));
    expect(shortDay).toHaveLength(1);
    expect(shortDay[0].line).toBe(3);
    expect(shortDay[0].reason).toContain('YYYY-MM-DD');

    const backwards = findings(cycle('w50', ['name: w50', 'start: 2026-12-18', 'end: 2026-12-07', 'goals: [E-1]']));
    expect(backwards).toHaveLength(1);
    expect(backwards[0].line).toBe(4);
    expect(backwards[0].reason).toContain('end');
    expect(backwards[0].reason).toContain('before');
    expect(findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-07', 'goals: [E-1]']))).toEqual([]);
    expect(findings(cycle('leap', ['name: leap', 'start: 2028-02-29', 'end: 2028-03-10', 'goals: [E-1]']))).toEqual([]);
  });

  it('risk:parsing a name that differs from the file name, and a file name outside ^[a-z0-9][a-z0-9-]*$, each give a finding naming the rename', () => {
    const differs = findings(cycle('w50', ['name: w51', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]']));
    expect(differs).toHaveLength(1);
    expect(differs[0]).toMatchObject({ file: 'accord/cycles/w50.md', line: 2 });
    expect(differs[0].reason).toContain('w51');
    expect(differs[0].reason).toContain('w50');

    for (const name of ['W 50', 'w_50', '-w50', 'Wk-50']) {
      const found = findings(cycle(name, [`name: ${name}`, 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]']));
      expect(found, name).toHaveLength(1);
      expect(found[0].file, name).toBe(`accord/cycles/${name}.md`);
      expect(found[0].reason, name).toContain('^[a-z0-9][a-z0-9-]*$');
      expect(found[0].reason, name).toContain('rename');
    }
    for (const name of ['w50', '2026-12', 'sprint-9', '9']) expect(findings(cycle(name)).filter((f) => f.reason.includes('rename')), name).toEqual([]);
  });

  it('risk:parsing a goal named twice is one finding at the repeat, and a frontmatter that is not YAML is one finding with the line', () => {
    const twice = findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1, E-1]']));
    expect(twice).toHaveLength(1);
    expect(twice[0].line).toBe(5);
    expect(twice[0].reason).toContain('goals');
    const broken = findings(cycle('w50', ['name: w50', 'start: [2026-12-07', 'end: 2026-12-18', 'goals: [E-1]']));
    expect(broken.length).toBeGreaterThan(0);
    expect(broken.every((f) => f.file === 'accord/cycles/w50.md' && f.line !== undefined)).toBe(true);
    expect(findings({ 'accord/cycles/w50.md': 'no frontmatter at all\n' })).toHaveLength(1);
  });
});

describe('lint.cycle-file: across files', () => {
  it('risk:complex-branching two cycles whose days overlap give one finding on each file naming the other, the end day counting; touching days apart do not', () => {
    const found = findings({ ...cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]']), ...cycle('w52', ['name: w52', 'start: 2026-12-18', 'end: 2026-12-31', 'goals: [E-1]']) });
    expect(found).toHaveLength(2);
    expect(found.map((f) => f.file)).toEqual(['accord/cycles/w50.md', 'accord/cycles/w52.md']);
    expect(found[0].reason).toContain('w52');
    expect(found[1].reason).toContain('w50');
    expect(found[0].line).toBe(3);
    const apart = findings({ ...cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-17', 'goals: [E-1]']), ...cycle('w52', ['name: w52', 'start: 2026-12-18', 'end: 2026-12-31', 'goals: [E-1]']) });
    expect(apart).toEqual([]);
    const nested = findings({ ...cycle('long', ['name: long', 'start: 2026-12-01', 'end: 2026-12-31', 'goals: [E-1]']), ...cycle('inner', ['name: inner', 'start: 2026-12-10', 'end: 2026-12-11', 'goals: [E-1]']) });
    expect(nested.map((f) => f.file)).toEqual(['accord/cycles/inner.md', 'accord/cycles/long.md']);
  });

  it('risk:complex-branching a goal with no ticket and no archive file, and a live goal that is not an epic, each give a finding naming the id at its line', () => {
    const unknown = findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1, Z-9]']));
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ file: 'accord/cycles/w50.md', line: 5 });
    expect(unknown[0].reason).toContain('Z-9');
    expect(unknown[0].reason).toContain('accord/archive/Z-9.md');

    const story = findings({ ...cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [S-1]']), 'accord/tickets/S-1.md': epic('S-1', 'It ships.', 'story') });
    expect(story).toHaveLength(1);
    expect(story[0].reason).toContain('S-1');
    expect(story[0].reason).toContain('epic');
  });

  it('risk:complex-branching a live goal epic with no Done when line, or only a comment under it, is a finding in an open cycle and none in a closed one', () => {
    for (const done of ['', '<!-- what done means -->', '<!--\nwhat\n-->']) {
      const open = findings({ ...cycle('w50'), 'accord/tickets/E-1.md': epic('E-1', done) });
      expect(open, done).toHaveLength(1);
      expect(open[0].file, done).toBe('accord/cycles/w50.md');
      expect(open[0].line, done).toBe(5);
      expect(open[0].reason, done).toContain('Done when');
      expect(findings({ ...cycle('w50', undefined, '## Report\nShipped.\n'), 'accord/tickets/E-1.md': epic('E-1', done) }), done).toEqual([]);
    }
    const noSection = [ '---', 'id: "E-1"', 'title: "Export"', 'type: epic', 'status: open', '---', '', '## Intent', 'x', '' ].join('\n');
    expect(findings({ ...cycle('w50'), 'accord/tickets/E-1.md': noSection })).toHaveLength(1);
  });

  it('risk:complex-branching a goal that is archived gives no finding and opens no archive file; a live copy of the id is judged as a live goal', () => {
    const archived = bareFindings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-9]']), ['accord/archive/E-9.md']);
    expect(archived).toEqual([]);
    const snapshot = bare(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-9]']), ['accord/archive/E-9.md']);
    expect(snapshot.archive).toBeUndefined();
    expect(Object.keys(snapshot.tickets)).toEqual([]);
    const live = bareFindings({ ...cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-9]']), 'accord/tickets/E-9.md': epic('E-9', '') }, ['accord/archive/E-9.md']);
    expect(live).toHaveLength(1);
    expect(live[0].reason).toContain('Done when');
  });
});

describe('lint.cycle-file: the folder', () => {
  it('risk:parsing a file under accord/cycles/ that is not <name>.md directly in it is a finding naming the fix, and .gitkeep is none', () => {
    const found = bareFindings({}, ['accord/cycles/notes/x.md', 'accord/cycles/x.txt', 'accord/cycles/.gitkeep']);
    expect(found.map((f) => f.file)).toEqual(['accord/cycles/notes/x.md', 'accord/cycles/x.txt']);
    for (const f of found) {
      expect(f.level).toBe('error');
      expect(f.reason).toContain('<name>.md');
    }
    expect(bareFindings({}, ['accord/cycles/.gitkeep', 'accord/cyclesx/a.txt', 'docs/accord/cycles/a.txt'])).toEqual([]);
  });
});

describe('the cycle reader', () => {
  it('risk:parsing cyclesOf lists the cycles by first day then name, a cycle with no readable days last, and reads a ## Report as closed', () => {
    const files = {
      ...cycle('late', ['name: late', 'start: 2026-12-21', 'end: 2026-12-31', 'goals: [E-1]']),
      ...cycle('b', ['name: b', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: []']),
      ...cycle('a', ['name: a', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: [E-1]'], '## Report\nShipped.\n'),
      ...cycle('broken', ['name: broken', 'owner: x']),
    };
    const list = cyclesOf(repo(files));
    expect(list.map((c) => c.name)).toEqual(['a', 'b', 'late', 'broken']);
    expect(list.map((c) => c.closed)).toEqual([true, false, false, false]);
    expect(list[2]).toMatchObject({ start: '2026-12-21', end: '2026-12-31', goals: ['E-1'] });
    expect(list[3]).toMatchObject({ goals: [] });
    expect(cyclesOf(loadSnapshot({ files: {}, tree: [] }))).toEqual([]);
  });

  it('risk:security a goal id with a control character is printed escaped, and a hostile id such as __proto__ is an unknown goal, not a crash', () => {
    const found = findings(cycle('w50', ['name: w50', 'start: 2026-12-07', 'end: 2026-12-18', 'goals: ["E-1\\u001b[31m", __proto__, constructor]']));
    expect(found).toHaveLength(3);
    expect(found.every((f) => !f.reason.includes('\u001b'))).toBe(true);
    expect(parseCycle('accord/cycles/w50.md', '---\nname: w50\n---\n').problems.length).toBeGreaterThan(0);
  });
});
