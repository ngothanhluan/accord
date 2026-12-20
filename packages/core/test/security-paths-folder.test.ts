// A security `path` entry meant as a folder but written without the trailing `/` guards only a file of that name (item 29). Lint says so in a warning that names the entry and the entry to write; the pattern
// itself stays in force as written and no gate refuses for it.
import { expect, it } from 'vitest';
import { LOCKED, lintSnapshot, loadSnapshot, securitySpec } from '../src/index.js';

const FILE = 'accord/product/security.md';
const RULE = 'lint.security-file';
const TREE = ['db/migrations/001.sql', 'db/migrations/002.sql', 'schema.sql', 'src/run.ts'];

/** A repository whose security file holds one `path` pattern, and whose tracked paths are `tree` plus the file itself. */
function found(entries: string, tree: string[] = TREE) {
  const files = { [FILE]: `# Security\n\n## Patterns\n\n- mig: path ${entries} — schema changes\n` };
  const snap = loadSnapshot({ files, tree: [...tree, FILE] });
  return { snap, findings: lintSnapshot(snap).findings.filter((f) => f.rule === RULE) };
}

it('risk:regression an entry with no slash that names a tracked folder is one warning naming the entry and the folder form to write (item 29)', () => {
  const { findings } = found('migrations');
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatchObject({ rule: RULE, level: 'warning', file: FILE, line: 5 });
  expect(findings[0].reason).toContain('"migrations"');
  expect(findings[0].reason).toContain('only a file named migrations');
  expect(findings[0].reason).toContain('write db/migrations/');
});

it('risk:regression an entry with an inner slash that is a tracked folder and lacks the trailing slash is one warning naming the folder form (item 29)', () => {
  const { findings } = found('db/migrations');
  expect(findings).toHaveLength(1);
  expect(findings[0]).toMatchObject({ rule: RULE, level: 'warning', file: FILE, line: 5 });
  expect(findings[0].reason).toContain('"db/migrations"');
  expect(findings[0].reason).toContain('write db/migrations/');
});

it('risk:regression the folder form, a file name that is no folder and an untracked name give no note (item 29)', () => {
  for (const entry of ['db/migrations/', 'schema.sql', 'src/run.ts', 'nothing-here']) expect(found(entry).findings, entry).toEqual([]);
});

it('risk:regression a letter-case difference still names the folder, and more than three folders of one name are listed three and a count (item 29)', () => {
  expect(found('MIGRATIONS').findings).toHaveLength(1);
  const many = found('migrations', ['a/migrations/x', 'b/migrations/x', 'c/migrations/x', 'd/migrations/x', 'e/migrations/x']).findings;
  expect(many).toHaveLength(1);
  expect(many[0].reason).toContain('a/migrations/');
  expect(many[0].reason).toContain('and 2 more');
  expect(many[0].reason).not.toContain('e/migrations/');
});

it('risk:security the note is never an error and the pattern stays in force as written: lint has no error-level finding and the entry is kept (item 29)', () => {
  const { snap, findings } = found('migrations');
  expect(findings.every((f) => f.level === 'warning')).toBe(true);
  expect(lintSnapshot(snap).findings.filter((f) => f.level === 'error' && f.file === FILE)).toEqual([]);
  const kept = securitySpec(snap).patterns.find((p) => p.id === 'mig');
  expect(kept?.entries).toEqual(['migrations']);
  expect(LOCKED).toContain(RULE);
});

it('risk:regression a repository with no tracked paths, or no security file, gives no note (item 29)', () => {
  expect(found('migrations', []).findings).toEqual([]);
  expect(lintSnapshot(loadSnapshot({ files: {}, tree: TREE })).findings.filter((f) => f.rule === RULE)).toEqual([]);
});
