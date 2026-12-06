// Output a tool writes into the working tree must never be committed by accident: vitest writes
// `.vitest/junit/output.xml` when it runs with the JUnit reporter, so the folder is ignored.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('risk:regression .gitignore lists .vitest/ on a line of its own (12-ac-9, D-12)', () => {
  const lines = readFileSync(fileURLToPath(new URL('../../../.gitignore', import.meta.url)), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());
  expect(lines).toContain('.vitest/');
});
