// Phase 9 D-10, 9-ac-6 and Rulings R9 to R11: the one scoring rule in core (`namesPath`, `recallOf`, `missedKind`, `scoutScore`) and the pure half of the ticket-truth rule (`ticketTruth`, `parseNameStatus`, `ticketTruthArgs`).
import { describe, expect, it } from 'vitest';
import { missedKind, namesPath, ownCommit, parseNameStatus, recallOf, scoutScore, ticketTruth, ticketTruthArgs } from '../src/index.js';

describe('namesPath', () => {
  it('risk:parsing a path is named only in full: ./ may precede it, a longer path or name around it does not name it, and a backslash reads as a slash (9-ac-6, D-10)', () => {
    expect(namesPath('the change is in ./src/a.js today', 'src/a.js')).toBe(true);
    expect(namesPath('src\\a.js', 'src/a.js')).toBe(true);
    expect(namesPath('see src/a.js.', 'src/a.js')).toBe(true);
    expect(namesPath('lib/src/c.js', 'src/c.js')).toBe(false);
    expect(namesPath('src/c.js.map', 'src/c.js')).toBe(false);
    expect(namesPath('src/c.jsx', 'src/c.js')).toBe(false);
    expect(namesPath('a bare c.js', 'src/c.js')).toBe(false);
  });
});

describe('recallOf', () => {
  it('risk:calculation recall is 1 for an empty truth and otherwise the named share, with the named and missed lists in truth order (9-ac-6, D-10)', () => {
    expect(recallOf('anything', [])).toEqual({ recall: 1, named: [], missed: [] });
    const r = recallOf('x src/b.ts and src/d.ts', ['src/d.ts', 'src/a.ts', 'src/b.ts', 'src/c.ts']);
    expect(r).toEqual({ recall: 0.5, named: ['src/d.ts', 'src/b.ts'], missed: ['src/a.ts', 'src/c.ts'] });
  });
});

describe('scoutScore', () => {
  it('risk:calculation a shortened ## Files entry names the one tracked path it ends, and a path ending in more than one tracked path does not (9-ac-6, D-10)', () => {
    const one = scoutScore({ report: '## Files\n- `a.ts`\n', truth: ['src/a.ts'], tracked: ['src/a.ts', 'src/b.ts'] });
    expect(one.recall).toBe(1);
    expect(one.missed).toEqual([]);
    const two = scoutScore({ report: '## Files\n- `a.ts`\n', truth: ['src/a.ts'], tracked: ['src/a.ts', 'lib/a.ts'] });
    expect(two.recall).toBe(0);
  });

  it('risk:calculation a path named only under ## Facts counts in recallReply and not in recall (R10) (9-ac-6, D-10)', () => {
    const report = '## Files\n- `src/a.ts`\n\n## Facts\n- the second file src/b.ts:3 also changes\n';
    const s = scoutScore({ report, truth: ['src/a.ts', 'src/b.ts'], tracked: ['src/a.ts', 'src/b.ts'] });
    expect(s.recall).toBe(0.5);
    expect(s.recallReply).toBe(1);
    expect(s.named).toEqual(['src/a.ts']);
    expect(s.missed).toEqual([{ path: 'src/b.ts', kind: 'other' }]);
  });

  it('risk:complex-branching a <name>:<path> row of ## Files is not scored and is counted in otherRows (9-ac-6, D-10)', () => {
    const s = scoutScore({ report: '## Files\n- `src/a.ts`\n- `tools:src/X.cs`\n', truth: ['src/a.ts'], tracked: ['src/a.ts'] });
    expect(s.otherRows).toBe(1);
    expect(s.recall).toBe(1);
    expect(s.missed).toEqual([]);
    expect(scoutScore({ report: '## Files\n- `src/a.ts`\n', truth: ['src/a.ts'], tracked: ['src/a.ts'] }).otherRows).toBe(0);
  });

  it('risk:calculation a report with no ## Files section names nothing, and the missed kinds come from the config and rendered paths given (9-ac-6, D-10)', () => {
    const s = scoutScore({ report: 'skipped: nothing\n', truth: ['gen/x.ts', 'doc.md'], tracked: [], config: 'generated:\n  - gen/\n' });
    expect(s.recall).toBe(0);
    expect(s.missed).toEqual([
      { path: 'gen/x.ts', kind: 'generated copy' },
      { path: 'doc.md', kind: 'other' },
    ]);
  });
});

describe('missedKind', () => {
  it('risk:complex-branching a missed path takes the first of test, generated copy, index export, config, skill text, other that it matches (R11) (9-ac-6, D-10)', () => {
    const rendered = ['.claude/skills/accord/SKILL.md'];
    const config = 'generated:\n  - docs/api/\n';
    const kind = (p: string) => missedKind(p, { config, rendered });
    expect(kind('test/a.test.ts')).toBe('test');
    expect(kind('src/a.spec.ts')).toBe('test');
    expect(kind('.claude/skills/accord/SKILL.md')).toBe('generated copy');
    expect(kind('docs/api/index.json')).toBe('generated copy');
    expect(kind('src/index.ts')).toBe('index export');
    expect(kind('package.json')).toBe('config');
    expect(kind('accord/config.yml')).toBe('config');
    expect(kind('x.yml')).toBe('config');
    expect(kind('packages/core/skills/shared/scout.md')).toBe('skill text');
    expect(kind('.claude/agents/x.md')).toBe('skill text');
    expect(kind('src/a.ts')).toBe('other');
    // first match wins: a test under a skills folder is a test, an index.json is an index export, not config
    expect(kind('packages/core/skills/test/a.md')).toBe('test');
    expect(kind('src/index.json')).toBe('index export');
    expect(missedKind('src/a.ts')).toBe('other');
  });
});

describe('ticketTruth', () => {
  const m = (path: string) => ({ status: 'M', path });
  it('risk:calculation modified and deleted paths are kept, added paths and the ticket\'s own files dropped, two commits united and sorted (R9) (9-ac-6, D-10)', () => {
    const truth = ticketTruth({
      ticket: 'T-1',
      commits: [
        [m('src/b.ts'), { status: 'A', path: 'src/new.ts' }, m('accord/tickets/T-1.md'), m('accord/tickets/T-1/scout.md'), { status: 'D', path: 'src/gone.ts' }],
        [m('src/a.ts'), m('src/b.ts'), { status: 'T', path: 'src/link.ts' }, m('accord/tickets/T-10/scout.md')],
      ],
    });
    expect(truth).toEqual(['accord/tickets/T-10/scout.md', 'src/a.ts', 'src/b.ts', 'src/gone.ts', 'src/link.ts']);
  });

  it('risk:calculation the tracked filter drops a path the scout commit did not hold, and no commit gives an empty list (R9) (9-ac-6, D-10)', () => {
    const commits = [[m('src/a.ts'), m('src/late.ts')]];
    expect(ticketTruth({ ticket: 'T-1', commits, tracked: ['src/a.ts'] })).toEqual(['src/a.ts']);
    expect(ticketTruth({ ticket: 'T-1', commits })).toEqual(['src/a.ts', 'src/late.ts']);
    expect(ticketTruth({ ticket: 'T-1', commits: [] })).toEqual([]);
  });
});

describe('ownCommit', () => {
  const change = (status: string, path: string) => ({ status, path });
  it('risk:complex-branching a commit is the ticket\'s own when it adds a file under its folder, and a commit that only edits, deletes or adds elsewhere is not (D-09)', () => {
    expect(ownCommit('T-1', [change('M', 'src/a.ts'), change('A', 'accord/tickets/T-1/scout.md')])).toBe(true);
    expect(ownCommit('T-1', [change('M', 'accord/tickets/T-1/scout.md'), change('M', 'accord/tickets/T-2/scout.md'), change('M', 'src/a.ts')])).toBe(false);
    expect(ownCommit('T-1', [change('D', 'accord/tickets/T-1/verification.md')])).toBe(false);
    expect(ownCommit('T-1', [change('A', 'accord/tickets/T-1.md'), change('A', 'accord/tickets/T-10/scout.md')])).toBe(false);
    expect(ownCommit('T-1', [])).toBe(false);
  });
});

describe('parseNameStatus and ticketTruthArgs', () => {
  it('risk:parsing git name-status output is read as pairs of a status and a path, and a half pair at the end is dropped (9-ac-6, D-10)', () => {
    expect(parseNameStatus('M\0a\0D\0b\0A\0c\0')).toEqual([
      { status: 'M', path: 'a' },
      { status: 'D', path: 'b' },
      { status: 'A', path: 'c' },
    ]);
    expect(parseNameStatus('')).toEqual([]);
    expect(parseNameStatus('M\0a\0D\0')).toEqual([{ status: 'M', path: 'a' }]);
  });

  it('risk:security the git argument lists hold --first-parent, --end-of-options before the ref and the ticket folder, and refuse a bad id or sha (T-09-11) (9-ac-6, D-10)', () => {
    const args = ticketTruthArgs('main', 'T-1');
    expect(args.commits).toContain('--first-parent');
    expect(args.commits.indexOf('--end-of-options')).toBeGreaterThan(-1);
    expect(args.commits.indexOf('--end-of-options')).toBe(args.commits.indexOf('main') - 1);
    expect(args.commits[args.commits.length - 1]).toBe('accord/tickets/T-1/');
    expect(args.commits).toContain('log.showSignature=false');
    expect(args.commits).toContain('--no-show-signature');
    expect(args.scoutAdd[args.scoutAdd.length - 1]).toBe('accord/tickets/T-1/scout.md');
    expect(args.scoutAdd.indexOf('--end-of-options')).toBe(args.scoutAdd.indexOf('main') - 1);
    const sha = 'a'.repeat(40);
    expect(args.diff(sha)).toEqual(['diff', '--name-status', '--no-renames', '-z', `${sha}^1`, sha, '--']);
    expect(args.tracked(sha)).toEqual(['ls-tree', '-r', '-z', '--name-only', sha]);
    expect(args.trackedBefore(sha)).toEqual(['ls-tree', '-r', '-z', '--name-only', sha + '^1']);
    expect(() => args.diff('--output=x')).toThrow();
    expect(() => args.tracked('HEAD')).toThrow();
    expect(() => ticketTruthArgs('main', '../x')).toThrow();
    expect(() => ticketTruthArgs('main', 'a/b')).toThrow();
    expect(() => ticketTruthArgs('main', '-x')).toThrow();
  });
});
