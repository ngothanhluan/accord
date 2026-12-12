// `accord lint` reports a malformed cycle file (`accord/cycles/<name>.md`) before any view or close reads it: each finding names the file, the line where it can and the fix.
import { describe, expect, it } from 'vitest';
import { lintSnapshot, loadSnapshot } from '../src/index.js';

const RULE = 'lint.cycle-file';

/** An epic with a `## Done when` line, as a goal of a cycle is. */
const epic = (id: string, done = 'The team can ship the export.'): string =>
  ['---', `id: "${id}"`, 'title: "Export"', 'type: epic', 'status: open', 'lane: S', '---', '', '## Understood', 'Export for everyone.', '', '## Done when', done, ''].join('\n');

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
