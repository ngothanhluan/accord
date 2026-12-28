// Phase 9 D-05, D-06 (9-ac-3): the wiring candidate list over tracked files and their text, and the `## Wiring` answer rules of `scoutCheck`. Pure: a tracked list and a read callback, no filesystem.
import { describe, expect, it } from 'vitest';
import { buildCandidates, CANDIDATE_CAP, isTestFile, scoutCheck } from '../src/index.js';
import type { Candidate } from '../src/index.js';

/** The facts of a repository given as a path-to-text map. */
const repo = (files: Record<string, string>) => ({ tracked: Object.keys(files).sort(), read: (paths: readonly string[]) => paths.map((p) => files[p]) });
const paths = (list: { listed: Candidate[] }): string[] => list.listed.map((c) => c.path);

const WIDGET = 'export function makeWidget() {}\n';

describe('the cap (Ruling "## Wiring has its own budget")', () => {
  it('risk:calculation CANDIDATE_CAP is the constant 12, read from no saved reply (9-ac-3, D-05)', () => {
    expect(CANDIDATE_CAP).toBe(12);
  });
});

const TESTS = ['src/Shop.Tests/CartTests.cs', 'Shop.UnitTests/A.cs', 'Shop.IntegrationTests/B.cs'];
// another word that ends the same way, the folder before the dot, another letter case, and a file that only bears the name
const NOT_TESTS = ['Shop.Contests/A.cs', 'Latests/A.cs', 'shop.tests/A.cs', 'Tests.Shared/A.cs', 'src/Shop.Tests'];

describe('.NET test folders', () => {
  it('risk:parsing a file under a folder named X.Tests, X.UnitTests or X.IntegrationTests is a test, and one under a folder that only looks like it is not', () => {
    for (const path of TESTS) expect(isTestFile(path), path).toBe(true);
    for (const path of NOT_TESTS) expect(isTestFile(path), path).toBe(false);
  });

  it('risk:calculation the lane advice of a .NET repository counts no file of a test project as expected, so it lifts no lane', () => {
    const code = ['A', 'B', 'C', 'D', 'E'].map((n) => `src/Shop/${n}.cs`);
    const paths = [...code, 'src/Shop.Tests/ATests.cs', 'Shop.IntegrationTests/BTests.cs'];
    const files = Object.fromEntries(paths.map((path) => [path, 'class X {}\n']));
    const text = '## Files\n' + paths.map((path) => `- \`${path}\`\n`).join('');
    const { lane } = scoutCheck({ ...repo(files), text });
    expect(lane?.expected).toEqual(code);
    expect(lane?.lifts).toEqual([]);
  });
});

describe('importers', () => {
  it('risk:parsing each import form of a relative specifier names the seed it ends at (9-ac-3, D-05)', () => {
    const files = {
      'src/widget.ts': WIDGET,
      'src/a.ts': "import { makeWidget } from './widget.js';\n",
      'lib/b.ts': "import { makeWidget } from '../src/widget';\n",
      'src/c.js': "const { makeWidget } = require('./widget');\n",
      'src/d.ts': "const m = await import('./widget.js');\n",
      'src/e.ts': "export * from './widget.js';\n",
      'src/f.ts': "import './widget.js';\n",
      'src/g.ts': "import { x } from '@scope/pkg';\nimport { y } from './other.js';\n",
      'src/other.ts': 'export const other = 1;\n',
    };
    const got = buildCandidates({ seeds: ['src/widget.ts'], ...repo(files) });
    expect(paths(got)).toEqual(['lib/b.ts', 'src/a.ts', 'src/c.js', 'src/d.ts', 'src/e.ts', 'src/f.ts']);
    expect(got.listed.every((c) => c.why === 'importer' && c.seed === 'src/widget.ts')).toBe(true);
  });

  it('risk:parsing a folder import names the index file of that folder, and a package name names nothing (9-ac-3, D-05)', () => {
    const files = {
      'src/lib/index.ts': 'export const helper = 1;\n',
      'src/user.ts': "import { helper } from './lib';\n",
      'src/pkg.ts': "import { thing } from '@scope/pkg';\n",
    };
    expect(paths(buildCandidates({ seeds: ['src/lib/index.ts'], ...repo(files) }))).toEqual(['src/user.ts']);
  });

  it('risk:parsing Python dotted and relative imports name the module file (9-ac-3, D-05)', () => {
    const files = {
      'pkg/mod.py': 'def make_widget():\n    pass\n',
      'app/a.py': 'from pkg.mod import make_widget\n',
      'pkg/b.py': 'from .mod import make_widget\n',
      'app/c.py': 'import pkg.mod\n',
      'app/d.py': 'from pkg import mod\n',
      'app/e.py': 'from other.mod import thing\n',
    };
    expect(paths(buildCandidates({ seeds: ['pkg/mod.py'], ...repo(files) }))).toEqual(['app/a.py', 'app/c.py', 'app/d.py', 'pkg/b.py']);
  });

  it('risk:parsing a test that imports a seed is kind test and is listed before an importer (9-ac-3, D-05)', () => {
    const files = {
      'src/widget.ts': WIDGET,
      'src/a.ts': "import { makeWidget } from './widget.js';\n",
      'test/widget.test.ts': "import { makeWidget } from '../src/widget.js';\n",
    };
    const got = buildCandidates({ seeds: ['src/widget.ts'], ...repo(files) });
    expect(got.listed.map((c) => `${c.path}:${c.why}`)).toEqual(['test/widget.test.ts:test', 'src/a.ts:importer']);
  });
});

describe('name users', () => {
  it('risk:parsing a file that uses an exported name with no import is a candidate of kind name, and a longer identifier does not count (9-ac-3, D-05)', () => {
    const files = {
      'src/widget.ts': WIDGET,
      'src/user.ts': 'const w = makeWidget();\n',
      'src/longer.ts': 'const w = makeWidgetX();\n',
      'src/prefixed.ts': 'const w = remakeWidget();\n',
    };
    const got = buildCandidates({ seeds: ['src/widget.ts'], ...repo(files) });
    expect(got.listed).toEqual([{ path: 'src/user.ts', why: 'name', seed: 'src/widget.ts', name: 'makeWidget' }]);
  });

  it('risk:parsing names under 4 characters and the stoplist are skipped, and export lists and Python names are read (9-ac-3, D-05)', () => {
    const files = {
      'src/short.ts': 'export const abc = 1;\nexport function init() {}\nexport const value = 2;\nexport { inner as Renamed };\n',
      'src/uses.ts': 'abc(); init(); value; Renamed;\n',
      'py/mod.py': 'def public_name():\n    pass\ndef _private_name():\n    pass\nclass Shape:\n    pass\n',
      'py/uses.py': '_private_name()\n',
      'py/uses2.py': 'Shape()\n',
    };
    const ts = buildCandidates({ seeds: ['src/short.ts'], ...repo(files) });
    expect(ts.listed.map((c) => `${c.path}:${c.name}`)).toEqual(['src/uses.ts:Renamed']);
    const py = buildCandidates({ seeds: ['py/mod.py'], ...repo(files) });
    expect(py.listed.map((c) => `${c.path}:${c.name}`)).toEqual(['py/uses2.py:Shape']);
  });

  it('risk:parsing a C# public class makes a file that uses its name a candidate (9-ac-3, D-05)', () => {
    const files = {
      'src/OrderService.cs': 'namespace App;\npublic class OrderService { }\n',
      'src/Api.cs': 'var s = new OrderService();\n',
      'src/Other.cs': 'var s = new Unrelated();\n',
    };
    expect(buildCandidates({ seeds: ['src/OrderService.cs'], ...repo(files) }).listed).toEqual([
      { path: 'src/Api.cs', why: 'name', seed: 'src/OrderService.cs', name: 'OrderService' },
    ]);
  });

  it('risk:calculation a file that is both an importer and a name user keeps the stronger reason (9-ac-3, D-05)', () => {
    const files = {
      'src/widget.ts': WIDGET,
      'src/both.ts': "import { makeWidget } from './widget.js';\nmakeWidget();\n",
    };
    expect(buildCandidates({ seeds: ['src/widget.ts'], ...repo(files) }).listed.map((c) => c.why)).toEqual(['importer']);
  });
});

describe('ranking and cap', () => {
  const many = (n: number): Record<string, string> => {
    const files: Record<string, string> = { 'src/widget.ts': WIDGET, 'test/widget.test.ts': "import { makeWidget } from '../src/widget.js';\n" };
    for (let i = 0; i < n; i++) files[`src/imp${String(i).padStart(2, '0')}.ts`] = "import { makeWidget } from './widget.js';\n";
    return files;
  };

  it('risk:calculation CANDIDATE_CAP + 3 importers, one of them a test, list the cap with the test first and leave 3 out (9-ac-3, D-05)', () => {
    // the test file plus CANDIDATE_CAP + 2 plain importers: CANDIDATE_CAP + 3 in all
    const got = buildCandidates({ seeds: ['src/widget.ts'], ...repo(many(CANDIDATE_CAP + 2)) });
    expect(got.listed).toHaveLength(CANDIDATE_CAP);
    expect(got.listed[0].path).toBe('test/widget.test.ts');
    expect(got.left).toBe(3);
    const all = buildCandidates({ seeds: ['src/widget.ts'], ...repo(many(CANDIDATE_CAP + 2)), cap: Infinity });
    expect(all.listed).toHaveLength(CANDIDATE_CAP + 3);
    expect(all.left).toBe(0);
  });

  it('risk:calculation tests come first, then importers, then name users, each in path order (9-ac-3, D-05)', () => {
    const files = {
      'src/widget.ts': WIDGET,
      'src/z-name.ts': 'makeWidget();\n',
      'src/b-imp.ts': "import { makeWidget } from './widget.js';\n",
      'src/a-imp.ts': "import { makeWidget } from './widget.js';\n",
      'test/t.test.ts': "import { makeWidget } from '../src/widget.js';\n",
    };
    expect(paths(buildCandidates({ seeds: ['src/widget.ts'], ...repo(files) }))).toEqual(['test/t.test.ts', 'src/a-imp.ts', 'src/b-imp.ts', 'src/z-name.ts']);
  });
});

describe('exclusions', () => {
  it('risk:security a seed path, a markdown file, .claude and .agents, generated and rendered paths and a file over 256 KiB are never candidates (9-ac-3, D-05)', () => {
    const imp = "import { makeWidget } from './widget.js';\nmakeWidget();\n";
    const files: Record<string, string> = {
      'src/widget.ts': WIDGET,
      'src/seed2.ts': imp,
      'src/ok.ts': imp,
      'src/notes.md': 'makeWidget is here\n',
      '.claude/x.ts': imp.replace('./widget.js', '../src/widget.js'),
      '.agents/y.ts': imp.replace('./widget.js', '../src/widget.js'),
      'src/gen/out.ts': imp.replace('./widget.js', '../widget.js'),
      'src/copy.ts': imp,
      'src/big.ts': imp + '// ' + 'x'.repeat(256 * 1024) + '\n',
    };
    const got = buildCandidates({ seeds: ['src/widget.ts', 'src/seed2.ts'], ...repo(files), config: 'accord: 0.27.0\ngenerated:\n  - src/gen/\n', rendered: ['src/copy.ts'] });
    expect(paths(got)).toEqual(['src/ok.ts']);
  });

  it('risk:security a seed git does not track, and one written with a `<name>:` prefix, seeds nothing; the other-repository rows are counted (9-ac-3, Ruling multi-repository)', () => {
    const files = { 'src/widget.ts': WIDGET, 'src/a.ts': "import { makeWidget } from './widget.js';\n" };
    const got = buildCandidates({ seeds: ['tools:src/widget.ts', 'src/missing.ts', 'tools:src/X.cs'], ...repo(files) });
    expect(got.listed).toEqual([]);
    expect(got.otherSeeds).toBe(2);
  });

  it('risk:security no pattern is built from file text: a name full of pattern characters is matched as plain text (T-09-05)', () => {
    const files = { 'src/weird.ts': 'export const makeWidget = 1;\n', 'src/a.ts': 'makeWidget.*+?\n' };
    expect(() => buildCandidates({ seeds: ['src/weird.ts'], ...repo(files) })).not.toThrow();
  });
});

describe('scoutCheck with candidates (D-05, D-06, R4)', () => {
  const files: Record<string, string> = {
    'src/widget.ts': WIDGET,
    'src/panel.ts': "import { makeWidget } from './widget.js';\nmakeWidget();\n",
    'src/menu.ts': "import { makeWidget } from './widget.js';\nmakeWidget();\n",
    'test/widget.test.ts': "import { makeWidget } from '../src/widget.js';\n",
  };
  const FIRST = '## Files\n- `src/widget.ts`\n\n## Facts\n- the export is at src/widget.ts:1\n';
  const WIRING =
    '## Wiring\n' +
    '- `src/panel.ts` - touched - it calls makeWidget, `src/panel.ts:2`\n' +
    '- `src/menu.ts` - untouched - no change, `src/menu.ts:1`\n' +
    '- `test/widget.test.ts` - untouched - no change, `test/widget.test.ts:1`\n';
  const ANSWERED = '## Files\n- `src/widget.ts`\n- `src/panel.ts`\n\n## Facts\n- the export is at src/widget.ts:1\n\n' + WIRING;
  const judge = (text: string, candidates = true) => scoutCheck({ ...repo(files), text, ...(candidates ? { candidates } : {}) });

  it('risk:calculation the answered reply builds the same list as its first reply, since a confirmed file seeds nothing (9-ac-3, D-06)', () => {
    const first = judge(FIRST);
    const second = judge(ANSWERED);
    expect(first.candidates?.listed.map((c) => c.path)).toEqual(['test/widget.test.ts', 'src/menu.ts', 'src/panel.ts']);
    expect(second.candidates?.listed.map((c) => c.path)).toEqual(['test/widget.test.ts', 'src/menu.ts', 'src/panel.ts']);
    expect(first.kinds).toEqual(['candidate-unanswered', 'candidate-unanswered', 'candidate-unanswered']);
    expect(second.failures).toEqual([]);
    expect(second.candidates).toMatchObject({ confirmed: 1, rejected: 2, unanswered: 0 });
    expect(second.lane?.expected).toEqual(['src/panel.ts', 'src/widget.ts']);
  });

  it('risk:calculation a candidate already in ## Files needs no answer (9-ac-3, D-06)', () => {
    const text = '## Files\n- `src/widget.ts`\n- `src/panel.ts`\n- `src/menu.ts`\n- `test/widget.test.ts`\n\n## Facts\n- at src/widget.ts:1\n';
    expect(judge(text).failures).toEqual([]);
  });

  it('risk:parsing a Wiring line that says neither touched nor untouched, has no path:line, or names no path is a wiring-fault (9-ac-3, D-06)', () => {
    const base = '## Files\n- `src/widget.ts`\n\n## Wiring\n';
    expect(judge(base + '- `src/menu.ts` - maybe - unsure, `src/menu.ts:1`\n').kinds).toContain('wiring-fault');
    expect(judge(base + '- `src/menu.ts` - untouched - no change\n').failures.join('\n')).toContain('cites no path:line');
    expect(judge(base + '- touched\n').kinds).toContain('wiring-fault');
    expect(judge(base + 'src/menu.ts untouched `src/menu.ts:1`\n').failures.join('\n')).toContain('is not a list line');
  });

  it('risk:calculation a candidate marked touched that ## Files does not list, and a ## Files entry marked untouched, are wiring-faults (9-ac-3, D-06)', () => {
    const touched = '## Files\n- `src/widget.ts`\n\n## Wiring\n- `src/panel.ts` - touched - calls it, `src/panel.ts:2`\n';
    expect(judge(touched).failures.join('\n')).toContain('marks src/panel.ts touched, but ## Files does not list it');
    const untouched = '## Files\n- `src/widget.ts`\n- `src/panel.ts`\n\n## Wiring\n- `src/panel.ts` - untouched - none, `src/panel.ts:2`\n';
    expect(judge(untouched).failures.join('\n')).toContain('marks src/panel.ts untouched, but ## Files lists it');
  });

  it('risk:regression without candidates:true, and with any other failure present, no list is built (9-ac-3, R4)', () => {
    expect(judge(FIRST, false).candidates).toBeUndefined();
    expect(judge(FIRST, false).failures).toEqual([]);
    const other = judge('## Files\n- `src/widget.ts`\n- `src/nope.ts`\n');
    expect(other.candidates).toBeUndefined();
    expect(other.kinds).toEqual(['files-untracked']);
  });

  it('risk:regression a report holding a skipped: line lists no candidate (9-ac-3, R4)', () => {
    expect(judge(FIRST + '\nskipped: the owner said so\n').candidates).toBeUndefined();
  });

  it('risk:calculation no ## Files section gives no list (9-ac-3, R4)', () => {
    expect(judge('## Facts\n- nothing\n').candidates).toBeUndefined();
  });
});

describe('the ## Wiring budget (Ruling "## Wiring has its own budget", 9-ac-3)', () => {
  const lines = (n: number): string => Array.from({ length: n }, (_, i) => `- \`src/w${i}.ts\` - untouched - none, \`src/w${i}.ts:1\``).join('\n\n') + '\n';
  const files: Record<string, string> = { 'src/widget.ts': WIDGET };
  for (let i = 0; i < 14; i++) files[`src/w${i}.ts`] = 'export const unrelated = 1;\n';
  const judge = (text: string, candidates = true) => scoutCheck({ ...repo(files), text, ...(candidates ? { candidates } : {}) });
  const head = '## Files\n- `src/widget.ts`\n\n';

  it('risk:calculation 13 lines that are not blank fail with one wiring-over-cap naming 13, and no list is built (9-ac-3)', () => {
    const got = judge(head + '## Wiring\n' + lines(13));
    expect(got.kinds.filter((k) => k === 'wiring-over-cap')).toHaveLength(1);
    expect(got.failures.find((f) => f.startsWith('## Wiring has'))).toBe('## Wiring has 13 lines that are not blank, over its own budget of 12 (one line per candidate)');
    expect(got.candidates).toBeUndefined();
  });

  it('risk:calculation 12 Wiring lines with blank lines between them pass, however long the rest of the reply is (9-ac-3)', () => {
    const rest = Array.from({ length: 32 }, (_, i) => `- fact ${i} at src/widget.ts:1`).join('\n');
    const got = judge(head + '## Facts\n' + rest + '\n\n## Wiring\n' + lines(12));
    expect(got.kinds).not.toContain('wiring-over-cap');
    expect(got.failures).toEqual([]);
  });

  it('risk:regression a reply with no ## Wiring at 37 lines, and any reply checked without candidates:true, gets no wiring-over-cap (9-ac-3)', () => {
    const long = head + '## Facts\n' + Array.from({ length: 35 }, (_, i) => `- fact ${i} at src/widget.ts:1`).join('\n') + '\n';
    expect(judge(long).kinds).not.toContain('wiring-over-cap');
    expect(judge(head + '## Wiring\n' + lines(13), false).kinds).not.toContain('wiring-over-cap');
  });
});
