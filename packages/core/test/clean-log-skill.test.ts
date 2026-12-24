// What worktree.md says about the lines of a session's own clean: what the hook prints, where the rest is, and when the owner is told.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const flat = readFileSync(new URL('../skills/accord/worktree.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');

const missing = (phrases: readonly string[]): string[] => phrases.filter((p) => !flat.includes(p));

it('risk:regression worktree.md says a session start prints only what waits for a person or failed, and where its other lines are', () => {
  expect(
    missing([
      'every session start, resume or /clear runs the same clean',
      'It prints only a clean that failed or was skipped and a folder or branch that waits for a person',
      'its other lines are in a log that `accord worktree clean --log` shows',
    ]),
  ).toEqual([]);
});

it('risk:regression worktree.md has the lines shown to the owner when, and only when, the hook marks them', () => {
  expect(missing(['When, and only when, the hook ends its lines with `tell the owner the lines above`, show them to the owner in your first reply', 'when it does not, say nothing about that clean'])).toEqual([]);
});
