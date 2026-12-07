// The discuss stage commits once per stage: every answer is on disk at once and one commit at its last step records them with a subject that names the decisions. Read from the source files: the rendered
// copies are checked equal to them by the sync test.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const DISCUSS = read('../skills/accord/intent-discuss.md');
// The accord skill is at its size cap, so the rule sits in worktree.md, the file every session reads first for its commit rules; SKILL.md names it in its first paragraph.
const SESSION = read('../skills/accord/worktree.md');
const SKILL = read('../skills/accord/SKILL.md');

/** The numbered steps of the discuss file, each flattened to one line of text, keyed by its number. */
const steps = (): Map<number, string> => {
  const found = new Map<number, string>();
  const parts = DISCUSS.split(/^(\d+)\. /m);
  for (let i = 1; i + 1 < parts.length; i += 2) found.set(Number(parts[i]), parts[i + 1]!.replace(/\s+/g, ' ').trim());
  return found;
};

/** The sentences of `step` that tell the reader to commit now: a sentence holding the verb "commit" that is not a "do not commit". */
const commitInstructions = (step: string): string[] =>
  step
    .split(/(?<=[.;:])\s+/)
    .filter((sentence) => /\b[Cc]ommit\b/.test(sentence.replace(/\b[Nn]ot commit\b/g, '')));

describe('the discuss stage commits once', () => {
  it('risk:regression steps 1, 2 and 4 of intent-discuss.md hold no instruction to commit, and step 8 holds the only one (999.96, R36)', () => {
    const all = steps();
    for (const n of [1, 2, 3, 4, 5, 6, 7]) expect(commitInstructions(all.get(n) ?? ''), `step ${n}`).toEqual([]);
    const eight = commitInstructions(all.get(8) ?? '');
    expect(eight.length, `step 8 holds ${JSON.stringify(eight)}`).toBe(1);
    expect(all.get(8)).toContain('accord subject intent <id> decisions D-');
    expect(all.get(8)).toContain('rulings only:');
  });

  it('risk:regression step 8 commits the ticket, discuss.md and the research records before the push and the gate (999.96, R36)', () => {
    const eight = steps().get(8) ?? '';
    const commit = eight.indexOf('accord subject intent <id> decisions D-');
    const push = eight.indexOf('accord worktree push <id>');
    const gate = eight.indexOf('accord gate ready <id>');
    expect(commit).toBeGreaterThanOrEqual(0);
    expect(push).toBeGreaterThan(commit);
    expect(gate).toBeGreaterThan(push);
    expect(eight).toContain('any research record');
  });

  it('risk:regression steps 1, 2 and 4 say the commit is made at step 8 (999.96)', () => {
    const all = steps();
    expect(all.get(1)).toContain('committed with the ticket at step 8');
    expect(all.get(2)).toContain('step 8');
    expect(all.get(4)).toMatch(/[Dd]o not commit yet/);
  });

  it('risk:data-loss step 6 reads discuss.md and the ticket from the worktree as they are, committed or not (999.96, R37)', () => {
    const six = steps().get(6) ?? '';
    expect(six).toContain('from the worktree as they are, committed or not');
    expect(six).toContain('the first line of discuss.md with neither a D-nn nor a Ruling is the next question');
  });
});

describe('the subject of a record-only change', () => {
  it('risk:regression the session rules of accord/worktree.md say a record-only change goes into the stage\'s next commit and name the three subject kinds (999.96)', () => {
    expect(SKILL).toContain('the session check in `./worktree.md`');
    const rules = SESSION.replace(/\s+/g, ' ');
    expect(rules).toContain('never a commit of its own');
    for (const kind of ['accord subject', 'intent', 'approach_round', 'plan_round']) expect(rules, kind).toContain('`' + kind + '`');
    expect(rules).toContain('a tail naming what it records');
  });
});
