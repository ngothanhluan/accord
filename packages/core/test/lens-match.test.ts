// Phase 11 plan 04 (11-ac-5, D-04, D-05): which team lenses a package's diff names. The lens file is data a team writes; matching is the security file's path-entry matcher, so there is one matcher.
import { describe, expect, it } from 'vitest';
import { BUILT_IN_LENS_NAMES, isRepoEntry, LENS_DIR, lensMatches, lensesFor, lintSnapshot, loadSnapshot, parseLens, SMELL_LENS, UI_LENS } from '../src/index.js';

const lens = (name: string, frontmatter: string[], body = '- A check.\n') => parseLens(`${LENS_DIR}${name}.md`, ['---', ...frontmatter, '---', '', body].join('\n'));

describe('lensMatches', () => {
  it('risk:regression a folder entry matches the paths under it, ignoring letter case, and not a sibling name (11-ac-5, D-05)', () => {
    const db = lens('db', ['paths: [src/db/]']);
    expect(lensMatches(db, ['src/db/x.ts'], [])).toBe(true);
    expect(lensMatches(db, ['SRC/DB/x.ts'], [])).toBe(true);
    expect(lensMatches(db, ['src/dbx.ts'], [])).toBe(false);
    expect(lensMatches(db, ['src/ui/a.ts'], [])).toBe(false);
    expect(lensMatches(db, [], [])).toBe(false);
  });

  it('risk:regression a bare entry matches a file of that name in any folder, and an entry with a slash matches that exact path (11-ac-5, D-05)', () => {
    const bare = lens('schema', ['paths: [schema.sql]']);
    expect(lensMatches(bare, ['a/b/schema.sql'], [])).toBe(true);
    expect(lensMatches(bare, ['schema.sql'], [])).toBe(true);
    expect(lensMatches(bare, ['a/b/myschema.sql'], [])).toBe(false);
    const exact = lens('one', ['paths: [db/schema.sql]']);
    expect(lensMatches(exact, ['db/schema.sql'], [])).toBe(true);
    expect(lensMatches(exact, ['x/db/schema.sql'], [])).toBe(false);
  });

  it('risk:regression a lens with no paths matches every package, even one with no changed file (11-ac-5, D-04)', () => {
    const every = lens('every', ['on_finding: warn']);
    expect(every.paths).toBeUndefined();
    expect(lensMatches(every, [], [])).toBe(true);
    expect(lensMatches(every, ['src/a.ts'], [])).toBe(true);
  });

  it('risk:regression a <name>:<path> entry matches only the changed paths of that repository, and a plain entry never matches another repository (11-ac-5, Lens Ruling)', () => {
    const tools = lens('tools', ['paths: [tools:src/]']);
    expect(lensMatches(tools, ['src/a.ts'], [{ name: 'tools', changed: ['src/Tools.cs'] }])).toBe(true);
    expect(lensMatches(tools, ['src/a.ts'], [{ name: 'tools', changed: ['docs/x.md'] }])).toBe(false);
    expect(lensMatches(tools, ['src/a.ts'], [{ name: 'other', changed: ['src/Tools.cs'] }])).toBe(false);
    expect(lensMatches(tools, ['src/a.ts'], [])).toBe(false);
    const plain = lens('plain', ['paths: [src/]']);
    expect(lensMatches(plain, [], [{ name: 'tools', changed: ['src/Tools.cs'] }])).toBe(false);
  });

  it('risk:parsing isRepoEntry reads a <repository>:<path> entry, and lensMatches treats an entry as another repository\'s exactly when it is true (RVT-05)', () => {
    expect(isRepoEntry('tools:src/')).toBe(true);
    expect(isRepoEntry('tools:src/db')).toBe(true);
    expect(isRepoEntry('src/db/')).toBe(false);
    expect(isRepoEntry('schema.sql')).toBe(false);
    expect(isRepoEntry(':src/')).toBe(false);
    // a repository entry never matches this repository's own paths, a plain entry never matches another repository's
    for (const entry of ['tools:src/', 'src/']) {
      const l = lens('x', [`paths: [${entry}]`]);
      const own = lensMatches(l, ['src/a.ts'], []);
      const other = lensMatches(l, [], [{ name: 'tools', changed: ['src/a.ts'] }]);
      expect(own).toBe(!isRepoEntry(entry));
      expect(other).toBe(isRepoEntry(entry));
    }
  });
});

describe('parseLens', () => {
  it('risk:parsing a lens file reads its paths, its on_finding mode (ask when absent) and its body, and takes its name from the file stem (11-ac-5, D-05, D-06)', () => {
    const a = parseLens('accord/lenses/db.md', '---\npaths: [src/db/, schema.sql]\non_finding: warn\n---\n\n- Every query uses parameters.\n');
    expect(a).toMatchObject({ name: 'db', paths: ['src/db/', 'schema.sql'], mode: 'warn', problems: [] });
    expect(a.body).toContain('- Every query uses parameters.');
    const b = parseLens('accord/lenses/a11y.md', '---\n---\n\n- Labels.\n');
    expect(b).toMatchObject({ name: 'a11y', mode: 'ask', problems: [] });
    expect(b.paths).toBeUndefined();
    // no frontmatter block at all is a lens with no paths
    const c = parseLens('accord/lenses/plain.md', '- Just a list.\n');
    expect(c).toMatchObject({ name: 'plain', mode: 'ask', problems: [] });
    expect(c.body).toBe('- Just a list.\n');
  });

  it('risk:parsing a lens whose frontmatter does not read keeps running (no paths, mode ask) and carries its problems (11-ac-5, D-05)', () => {
    const bad = parseLens('accord/lenses/x.md', '---\non_finding: stop\npaths: []\nextra: 1\n---\n\n- A.\n');
    expect(bad.problems.length).toBeGreaterThan(0);
    expect(bad.paths).toBeUndefined();
    expect(bad.mode).toBe('ask');
  });

  it('risk:parsing the built-in lens names are the role lenses, ui, smell, adversarial and slice-integration (D-04, D-18)', () => {
    expect([...BUILT_IN_LENS_NAMES]).toEqual(['intent', 'quality', 'security', 'integration', 'both', 'ui', 'smell', 'adversarial', 'slice-integration']);
  });

  it('risk:security a team file accord/lenses/smell.md has a problem naming the built-in lenses, so lint.lens-file reports it (D-18, T-10.1.1-08)', () => {
    const taken = parseLens(`${LENS_DIR}smell.md`, '---\non_finding: warn\n---\n\n- A weaker check.\n');
    expect(taken.problems).toHaveLength(1);
    expect(taken.problems[0].reason).toContain('"smell"');
    expect(taken.problems[0].reason).toContain(BUILT_IN_LENS_NAMES.join(', '));
    const files = { [`${LENS_DIR}smell.md`]: '---\non_finding: warn\n---\n\n- A weaker check.\n' };
    const found = lintSnapshot(loadSnapshot({ files, tree: Object.keys(files) })).findings.filter((f) => f.rule === 'lint.lens-file');
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('smell');
  });
});

describe('lensesFor', () => {
  const lenses = [lens('zeta', []), lens('db', ['paths: [src/db/]']), lens('alpha', ['paths: [src/ui/]'])];

  it('risk:regression lane M, L and P get the matching lenses in name order, and lane S none (11-ac-5, D-04)', () => {
    for (const lane of ['M', 'L', 'P']) {
      expect(lensesFor(lenses, { lane, changed: ['src/db/x.ts'], others: [] }).map((l) => l.name)).toEqual(['db', 'zeta']);
    }
    expect(lensesFor(lenses, { lane: 'S', changed: ['src/db/x.ts'], others: [] })).toEqual([]);
    expect(lensesFor(lenses, { lane: undefined, changed: ['src/db/x.ts'], others: [] })).toEqual([]);
    expect(lensesFor(lenses, { lane: 'M', changed: ['src/other.ts'], others: [] }).map((l) => l.name)).toEqual(['zeta']);
  });

  it('risk:regression a lens file whose name breaks the name rule is neither printed nor required, and lint.lens-file is the one place that reports it (WR-02, 11-ac-5, D-05)', () => {
    // a round can only record `Lens: <name> ran` for a lower-case name and `review-package --lens` takes only one, so a lens named otherwise could never be run: it is left out
    const named = ['DB-Review', 'db_review', 'db.review', '-db'].map((name) => lens(name, []));
    for (const l of named) expect(l.problems.length, l.name).toBeGreaterThan(0);
    expect(lensesFor([...named, lens('db', [])], { lane: 'M', changed: ['src/x.ts'], others: [] }).map((l) => l.name)).toEqual(['db']);
    expect(lensesFor(named, { lane: 'M', changed: ['src/x.ts'], others: [] })).toEqual([]);
    // the lint finding stays
    const files = { [`${LENS_DIR}DB-Review.md`]: '---\non_finding: block\n---\n\n- A check.\n' };
    const found = lintSnapshot(loadSnapshot({ files, tree: Object.keys(files) })).findings.filter((f) => f.rule === 'lint.lens-file');
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('^[a-z0-9][a-z0-9-]*$');
  });
});

describe('the smell lens (D-18)', () => {
  it('risk:regression the checklist is core data of mode block with no paths and no problem, each item a list item naming a failing case or a cost, and it names the glossary (D-18)', () => {
    expect(SMELL_LENS.name).toBe('smell');
    expect(SMELL_LENS.mode).toBe('block');
    expect(SMELL_LENS.paths).toBeUndefined();
    expect(SMELL_LENS.problems).toEqual([]);
    const items = SMELL_LENS.body.split('\n').filter((l) => l.trim() !== '');
    expect(items.length).toBeGreaterThanOrEqual(11);
    for (const line of items) {
      expect(line.startsWith('- '), line).toBe(true);
      expect(/failing case|cost/.test(line), line).toBe(true);
    }
    const text = SMELL_LENS.body.toLowerCase();
    for (const item of ['restate', 'defensive', 'swallow', 'one implementation', 'forward', 'nothing sets', 'dead branch', 'near-duplicate', 'noise', 'magic value', 'drifts from the glossary', '`## glossary` block']) {
      expect(text, item).toContain(item);
    }
    expect(SMELL_LENS.body).not.toContain('\\');
  });

  it('risk:regression lensesFor with smell true lists the built-in smell lens once, before the team lenses, and never runs a team file of that name (D-18)', () => {
    const teamSmell = lens('smell', ['on_finding: warn'], '- A weaker check.\n');
    const db = lens('db', []);
    const picked = lensesFor([teamSmell, db], { lane: 'M', changed: ['src/x.ts'], others: [], smell: true });
    expect(picked.map((l) => l.name)).toEqual(['smell', 'db']);
    expect(picked[0]).toBe(SMELL_LENS);
    expect(picked[0].body).toBe(SMELL_LENS.body);
    // with smell false or absent the built-in lens is not run, and the team file of that name still is not
    expect(lensesFor([teamSmell, db], { lane: 'M', changed: ['src/x.ts'], others: [] }).map((l) => l.name)).toEqual(['db']);
    expect(lensesFor([teamSmell, db], { lane: 'M', changed: ['src/x.ts'], others: [], smell: false }).map((l) => l.name)).toEqual(['db']);
  });

  it('risk:regression ui comes first, then smell, then the team lenses by name, and lane S, lane R and no lane get none (D-18)', () => {
    const names = (lane: string | undefined) => lensesFor([lens('zeta', []), lens('db', [])], { lane, changed: ['src/x.ts'], others: [], ui: true, smell: true }).map((l) => l.name);
    for (const lane of ['M', 'L', 'P']) expect(names(lane), lane).toEqual(['ui', 'smell', 'db', 'zeta']);
    for (const lane of ['S', 'R', undefined]) expect(names(lane), String(lane)).toEqual([]);
    expect(lensesFor([], { lane: 'M', changed: [], others: [], ui: true, smell: true })).toEqual([UI_LENS, SMELL_LENS]);
  });
});
