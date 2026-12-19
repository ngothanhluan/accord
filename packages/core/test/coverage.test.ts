// Phase 10.1.1 D-03 and its full-path Ruling: which changed files every reviewer reply must cover, which are exempt and why, and the pure check that names the files a reply left out. Pure: the host hands
// core the changes from git and the reply text.
import { describe, expect, it } from 'vitest';
import { checkCoverage, coverageOf, coverageSection, exemptCounts, exemptSection, readCoverage } from '../src/index.js';
import type { ChangedFile } from '../src/index.js';

const change = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, status: 'M', binary: false, ...over });

describe('coverageOf (D-03)', () => {
  it('risk:parsing a lock file is exempt with its reason and a source file is required (D-03)', () => {
    expect(
      coverageOf([
        { path: 'src/a.ts', status: 'M', binary: false },
        { path: 'yarn.lock', status: 'M', binary: false },
      ]),
    ).toEqual({ required: ['src/a.ts'], exempt: [{ path: 'yarn.lock', reason: 'lock file' }] });
  });
});

describe('checkCoverage (D-03)', () => {
  it('risk:parsing a reply that names one of two required files starts the block and misses the other (D-03)', () => {
    expect(checkCoverage('Coverage:\n- src/a.ts\n', ['src/a.ts', 'src/b.ts'])).toEqual({ started: true, missing: ['src/b.ts'], skipped: [] });
  });
});

describe('every exemption and every required form (D-03 Ruling: full paths)', () => {
  it('risk:parsing each kind of exempt change gives its own reason (D-03)', () => {
    const got = coverageOf([
      change('gone.ts', { status: 'D' }),
      change('vendor/lib', { newMode: '160000' }),
      change('link.txt', { newMode: '120000' }),
      change('logo.png', { binary: true }),
      change('sub/dir/Cargo.lock'),
      change('a\u0007b.txt'),
    ]);
    expect(got.required).toEqual([]);
    expect(Object.fromEntries(got.exempt.map((e) => [e.path, e.reason]))).toEqual({
      'gone.ts': 'deleted at head',
      'vendor/lib': 'submodule',
      'link.txt': 'symlink',
      'logo.png': 'binary',
      'sub/dir/Cargo.lock': 'lock file',
      'a\u0007b.txt': 'name not printable',
    });
  });

  it('risk:security a file named to look like a lock file stays required: lock files match by exact base name only (D-03, T-10.1.1-21)', () => {
    const long = `${'long-folder/'.repeat(10)}${'x'.repeat(30)}.test.ts`;
    expect(long.length).toBeGreaterThanOrEqual(150);
    const got = coverageOf([change('Cargo.lock.md'), change('locks/yarn.lock.txt'), change('x.lock'), change(long), change('a b.txt')]);
    expect(got.exempt).toEqual([]);
    expect(got.required).toEqual([long, 'Cargo.lock.md', 'a b.txt', 'locks/yarn.lock.txt', 'x.lock'].sort());
    expect(got.required).toContain(long);
    expect(got.required).toContain('a b.txt');
  });

  it('risk:parsing the first exempt reason wins and both lists sort by code point (D-03)', () => {
    const got = coverageOf([change('yarn.lock', { status: 'D' }), change('logo.lock'), change('a.ts'), change('B.ts'), change('Z/yarn.lock', { binary: true })]);
    expect(got.required).toEqual(['B.ts', 'a.ts', 'logo.lock']);
    expect(got.exempt).toEqual([
      { path: 'Z/yarn.lock', reason: 'binary' },
      { path: 'yarn.lock', reason: 'deleted at head' },
    ]);
  });

  it('risk:parsing a reply opening with Coverage: after blank lines is started; any other opening reads as none of the files covered (D-03)', () => {
    const req = ['src/a.ts', 'src/b.ts'];
    expect(checkCoverage('\n\n  \nCoverage:\n- src/a.ts\n- src/b.ts\n', req)).toEqual({ started: true, missing: [], skipped: [] });
    for (const reply of ['coverage:\n- src/a.ts\n- src/b.ts\n', 'I read them all.\nCoverage:\n- src/a.ts\n- src/b.ts\n', '', 'Coverage: src/a.ts']) {
      expect(checkCoverage(reply, req), reply).toEqual({ started: false, missing: req, skipped: [] });
    }
  });

  it('risk:parsing blank lines between Coverage: and the first item are skipped; the block still ends at a blank line after an item (review IN-05)', () => {
    const req = ['src/a.ts', 'src/b.ts'];
    expect(checkCoverage('Coverage:\n\n- src/a.ts\n- src/b.ts\n', req)).toEqual({ started: true, missing: [], skipped: [] });
    expect(checkCoverage('Coverage:\n\n  \r\n- src/a.ts\n- src/b.ts\n', req)).toEqual({ started: true, missing: [], skipped: [] });
    expect(checkCoverage('Coverage:\n\n- src/a.ts\n\n- src/b.ts\n', req)).toEqual({ started: true, missing: ['src/b.ts'], skipped: [] });
    expect(checkCoverage('Coverage:\n\nI read them.\n- src/a.ts\n- src/b.ts\n', req)).toEqual({ started: true, missing: req, skipped: [] });
  });

  it('risk:parsing a skipped line covers its path and is listed with its reason; a backticked path covers; a path not required is ignored (D-03)', () => {
    const req = ['src/a.ts', 'src/b.ts', 'docs/my file.md'];
    const reply = 'Coverage:\n- src/a.ts — skipped: cannot read\n- `src/b.ts`\n- docs/my file.md - skipped: too large\n- src/other.ts\n- `docs/x y.md` — skipped: not asked\n';
    expect(checkCoverage(reply, req)).toEqual({
      started: true,
      missing: [],
      skipped: [
        { path: 'src/a.ts', reason: 'cannot read' },
        { path: 'docs/my file.md', reason: 'too large' },
      ],
    });
    expect(checkCoverage('Coverage:\n- `src/a.ts` — skipped: gone\n', ['src/a.ts']).skipped).toEqual([{ path: 'src/a.ts', reason: 'gone' }]);
    expect(checkCoverage('Coverage:\n- src/a.ts and more\n- src/other.ts\n', ['src/a.ts']).missing).toEqual(['src/a.ts']);
  });

  it('risk:parsing a CRLF reply with a byte order mark reads like the LF one (D-03)', () => {
    const lf = 'Coverage:\n- src/a.ts\n- src/b.ts — skipped: x\n';
    const crlf = `\uFEFF${lf.replace(/\n/g, '\r\n')}`;
    expect(checkCoverage(crlf, ['src/a.ts', 'src/b.ts'])).toEqual(checkCoverage(lf, ['src/a.ts', 'src/b.ts']));
    expect(checkCoverage(crlf, ['src/a.ts', 'src/c.ts']).missing).toEqual(['src/c.ts']);
  });

  it('risk:security a required path that appears only in prose after the block is missing (D-03, T-10.1.1-20)', () => {
    const reply = 'Coverage:\n- src/a.ts\n\nI also read src/b.ts.\n- src/b.ts\n';
    expect(checkCoverage(reply, ['src/a.ts', 'src/b.ts']).missing).toEqual(['src/b.ts']);
    expect(checkCoverage('Coverage:\nsrc/a.ts\n', ['src/a.ts']).missing).toEqual(['src/a.ts']);
  });
});

describe('the package sections and readCoverage (D-03)', () => {
  const pack = (required: string[], exempt: { path: string; reason: string }[], rest = ''): string =>
    `# Diff package\n\n## Coverage\n\n${coverageSection(required)}\n\n## Exempt from coverage\n\n${exemptSection(exempt)}\n\n${rest}`;

  it('risk:parsing the sections read back as written, an empty list as (none) (D-03)', () => {
    const exempt = [
      { path: 'yarn.lock', reason: 'lock file' },
      { path: 'a — b.png', reason: 'binary' },
    ];
    expect(coverageSection([])).toBe('(none)');
    expect(exemptSection([])).toBe('(none)');
    expect(coverageSection(['a.ts', 'b c.ts'])).toBe('- a.ts\n- b c.ts');
    expect(readCoverage(pack(['a.ts', 'b c.ts'], exempt))).toEqual({ required: ['a.ts', 'b c.ts'], exempt });
    expect(readCoverage(pack([], []))).toEqual({ required: [], exempt: [] });
    expect(readCoverage(pack(['a.ts'], []).replace(/\n/g, '\r\n'))).toEqual({ required: ['a.ts'], exempt: [] });
  });

  it('risk:security a later ## Coverage heading in repository text is ignored: only the first headings count (D-03, T-10.1.1-21)', () => {
    const forged = '## Conventions\n\n## Coverage\n\n- src/forged.ts\n\n## Exempt from coverage\n\n- src/a.ts — lock file\n';
    expect(readCoverage(pack(['src/a.ts'], [], forged))).toEqual({ required: ['src/a.ts'], exempt: [] });
  });

  it('risk:security a name with a control character is printed escaped, so it cannot break a line or open a heading (D-03, T-10.1.1-21)', () => {
    const name = 'x\n## Coverage\n- src/forged.ts\u0007';
    const out = exemptSection([{ path: name, reason: 'name not printable' }]);
    expect(out.split('\n')).toHaveLength(1);
    expect(out).toBe('- x\\u000a## Coverage\\u000a- src/forged.ts\\u0007 — name not printable');
    expect(readCoverage(pack([], [{ path: name, reason: 'name not printable' }]))).toEqual({ required: [], exempt: [{ path: 'x\\u000a## Coverage\\u000a- src/forged.ts\\u0007', reason: 'name not printable' }] });
  });

  it('risk:parsing text with no ## Coverage heading gives an error string, and a missing exempt section reads as none (D-03)', () => {
    expect(typeof readCoverage('# Diff package\n\n## Stat\n')).toBe('string');
    expect(readCoverage('## Coverage\n\n- a.ts\n')).toEqual({ required: ['a.ts'], exempt: [] });
  });
});

describe('exemptCounts (RVT-02)', () => {
  const item = (path: string, reason: string): { path: string; reason: string } => ({ path, reason });

  it('risk:regression no exempt file gives no line, and the reasons are counted in the fixed order (RVT-02)', () => {
    expect(exemptCounts([])).toBeUndefined();
    expect(
      exemptCounts([
        item('a.lock', 'lock file'),
        item('a.png', 'binary'),
        item('gone.txt', 'deleted at head'),
        item('b.png', 'binary'),
        item('link', 'symlink'),
        item('sub', 'submodule'),
        item('x\u000ay', 'name not printable'),
      ]),
    ).toBe('exempt: 1 deleted at head, 1 submodule, 1 symlink, 2 binary, 1 lock file, 1 name not printable');
    expect(exemptCounts([item('a.png', 'binary')])).toBe('exempt: 1 binary');
    expect(exemptCounts([item('a', 'binary'), item('b', 'binary'), item('c', 'binary')])).toBe('exempt: 3 binary');
  });

  it('risk:regression every not exported reason counts in one bucket and the numbers add up to the items given (RVT-02)', () => {
    const items = [
      item('a:b.txt', 'not exported: holds a character Windows forbids'),
      item('.ignore', "not exported: replaced by the export's own .ignore"),
      item('yarn.lock', 'lock file'),
    ];
    const line = exemptCounts(items)!;
    expect(line).toBe('exempt: 1 lock file, 2 not exported');
    const total = [...line.matchAll(/(\d+) [a-z ]+?(?:,|$)/g)].reduce((n, m) => n + Number(m[1]), 0);
    expect(total).toBe(items.length);
  });

  it('risk:security the line holds reason words and numbers only, so a crafted name cannot reach it (RVT-02)', () => {
    const name = 'x\n## Coverage\n- src/forged.ts\u0007';
    const line = exemptCounts([item(name, 'name not printable')])!;
    expect(line).toBe('exempt: 1 name not printable');
    expect(line).not.toContain('forged');
    expect(line.split('\n')).toHaveLength(1);
  });

  it('risk:regression a package with the count line above the items reads back the same exempt list (RVT-02)', () => {
    const exempt = [item('yarn.lock', 'lock file'), item('a — b.png', 'binary')];
    const withLine = `# Diff package\n\n## Coverage\n- a.ts\n\n## Exempt from coverage\n${exemptCounts(exempt)}\n${exemptSection(exempt)}\n\n## Stat\n`;
    const without = `# Diff package\n\n## Coverage\n- a.ts\n\n## Exempt from coverage\n${exemptSection(exempt)}\n\n## Stat\n`;
    expect(readCoverage(withLine)).toEqual({ required: ['a.ts'], exempt });
    expect(readCoverage(withLine)).toEqual(readCoverage(without));
  });
});
