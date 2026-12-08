// Phase 8.1 G3a (D-09 step 4) `accord conventions write <file>`: put the convention lines the owner accepted, and only those, on a new branch conventions/<date> made from origin's default
// branch, in a temporary worktree, and push it. The skill opens the pull request and never merges it: these lines become what every executor brief carries, so they reach the default
// branch only after the owner reads them. Nothing of the checkout the command runs in is written: the branch, worktree and push are `writeOnNewBranch`'s (branch-write.ts).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ENFORCED_BY_LINE, lineProblem, SECRET_FIX, secretProblem, templates } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { NOTHING, writeOnNewBranch } from './branch-write.js';
import { utcDate } from './queue.js';

const CONVENTIONS = 'accord/product/conventions.md';
const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const FORMAT_FIX = 'write each accepted line as "- <convention> — enforced by: <rule id or prose>", on one line of at most 300 characters, with no comment marker';

/** The accepted lines of the file with their 1-based line numbers; a line that cannot be read stops the run, naming it and the fix. */
function acceptedLines(text: string, name: string): { n: number; line: string }[] {
  const out: { n: number; line: string }[] = [];
  const lines = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (line.trim() === '') return;
    const where = `line ${i + 1} of ${shown(name)}`;
    const refuse = (why: string): never => {
      throw new UsageError(`${where} ${why} (${shown(line.slice(0, 80))}) - fix: ${FORMAT_FIX}${NOTHING}`);
    };
    // a line that holds a secret is refused without being quoted, as the rules, glossary and candidates writers refuse it
    const secret = secretProblem(line);
    if (secret !== undefined) throw new UsageError(`${where} ${secret.reason} - fix: ${SECRET_FIX}${NOTHING}`);
    // D-12: the length, hidden-character and reserved-start refusals are the delivery check's, so the writer accepts exactly what delivery will deliver
    const verdict = lineProblem(line);
    if (verdict !== undefined) refuse(verdict.reason);
    if (line.includes('<!--') || line.includes('-->')) refuse('holds an HTML comment marker');
    if (!ENFORCED_BY_LINE.test(line)) refuse('does not read "- <convention> — enforced by: <rule id or prose>"');
    out.push({ n: i + 1, line });
  });
  return out;
}

export function conventionsWrite(ctx: CommandContext, file: string, cwd: string): number {
  let text: string;
  try {
    text = readFileSync(resolve(cwd, file), 'utf8');
  } catch {
    throw new UsageError(`cannot read ${shown(file)} - fix: write the accepted lines to a file outside the repository and give accord conventions write its path${NOTHING}`);
  }
  const wanted = acceptedLines(text, file);
  if (wanted.length === 0) throw new UsageError(`${shown(file)} holds no accepted line - fix: write the lines the owner said yes to, one per line${NOTHING}`);

  const date = utcDate();
  return writeOnNewBranch(ctx, {
    command: 'conventions write',
    kind: 'conventions',
    id: date,
    branch: 'conventions/' + date,
    folder: 'accord-conventions-',
    committed: 'the conventions are',
    paths: [CONVENTIONS],
    files: (onDefault, short) => {
      // the file as the default branch has it (the template when the default branch has none), never this checkout's copy
      const current = onDefault[CONVENTIONS] ?? templates['conventions.md'];
      const have = new Set(current.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()));
      const added: string[] = [];
      for (const { line } of wanted) {
        if (have.has(line)) {
          ctx.stdout.write(`skipped: ${shown(line)} (already in ${CONVENTIONS})\n`);
          continue;
        }
        have.add(line);
        added.push(line);
      }
      if (added.length === 0) throw new UsageError(`every accepted line is already in ${CONVENTIONS} on ${short}${NOTHING}`);
      const eol = current.includes('\r\n') ? '\r\n' : '\n';
      return { [CONVENTIONS]: (current === '' || /\n$/.test(current) ? current : current + eol) + added.map((l) => l + eol).join('') };
    },
  });
}
