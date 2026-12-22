// The session rule of worktree.md about the next action of a printed line: only a line that needs an action ends with it (or follows a `next:` line), and a line that needs none, such as `pushed:`, carries none.
// The commands print `pushed:` and similar lines with no next action, so a rule that said every line carries one was false.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('../skills/accord/worktree.md', import.meta.url)), 'utf8').replace(/\s+/g, ' ');

it('risk:regression worktree.md says a line that needs an action ends with it or follows a next: line, and a line that needs none, such as pushed:, carries none', () => {
  expect(source).toContain('that needs an action ends with its next action (` - next: ...`), or follows a line `next: ...` before an `enter:` or `stop:` block: do what it says');
  expect(source).toContain('A line that needs no action, such as `pushed:`, carries none');
});

it('risk:regression worktree.md no longer says that every printed line of those commands ends with a next action', () => {
  expect(source).not.toContain('Every line printed by');
  expect(source).not.toMatch(/every line[^.]*ends with its next action/i);
});
