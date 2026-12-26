// The message about a deleted approved or done ticket, which the CI workflow and verify both get from one command, names the
// branch `accord drop` pushes, never a literal `drop/<t>`: under a `{slug}` branch template `accord drop`
// pushes another name, and a message naming `drop/<t>` would send the person to a branch that does not exist.
// The words are the command's (`accord gate deletions`); this repository's committed workflow holds its own copy until its pin reaches the command.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deletionLine, initFiles } from '../src/index.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string): string => readFileSync(ROOT + file, 'utf8').replace(/\r\n/g, '\n');
const flat = (s: string): string => s.replace(/\s+/g, ' ');

const PKG = JSON.parse(read('packages/cli/package.json')) as { name: string; version: string };
const MARK = 'cannot be deleted before it is dropped';
const NEW_CLAUSE =
  'run accord drop $gone_id, merge the pull request of the branch accord drop $gone_id pushes, merge the default branch into this branch and push';

const generated = initFiles({ name: PKG.name, version: PKG.version }).find((f) => f.path === '.github/workflows/accord.yml');
const generatedText = generated?.text ?? '';
const ownCopy = read('.github/workflows/accord.yml');
const ownAsks = ownCopy.includes(' gate deletions --base "$BASE"');
/** The command's line, with the shell's name for the id. */
const MESSAGE = deletionLine('$gone_id', 'not-dropped');

/** The one line of a workflow text that holds the deleted-ticket echo. */
function echoLine(text: string): string {
  const lines = text.split('\n').filter((l) => l.includes(MARK));
  expect(lines.length).toBe(1);
  return lines[0] ?? '';
}

/** The message the echo prints, from the text after `echo "` up to its closing quote. */
function echoMessage(line: string): string {
  const open = line.indexOf('echo "');
  const body = line.slice(open + 'echo "'.length);
  return body.slice(0, body.lastIndexOf('"'));
}

describe('the deleted-ticket message names the branch accord drop pushes', () => {
  it('risk:regression the generated workflow entry exists, so the checks below read a real text', () => {
    expect(generated).toBeDefined();
    expect(generatedText.length).toBeGreaterThan(0);
  });

  it('risk:regression the command tells the person to merge the pull request of the branch accord drop pushes, and the generated workflow prints no message of its own', () => {
    expect(MESSAGE).toContain(NEW_CLAUSE);
    expect(MESSAGE).not.toContain('drop/$gone_id');
    expect(generatedText).not.toContain(MARK);
  });

  it('risk:regression this repository copy of the workflow holds the same words as the command', () => {
    if (ownAsks) expect(ownCopy).not.toContain(MARK);
    else expect(echoMessage(echoLine(ownCopy))).toBe(MESSAGE);
    expect(ownCopy).not.toContain('drop/$gone_id');
  });

  it('risk:security the line holds no backtick and no command substitution', () => {
    for (const line of [MESSAGE, ...(ownAsks ? [] : [echoMessage(echoLine(ownCopy))])]) {
      expect(line).not.toContain('`');
      expect(line).not.toContain('$(');
    }
  });

  it('risk:regression the verify skill leaves the message to the command, names no drop/<t> and keeps its guard phrase', () => {
    const skill = flat(read('packages/core/skills/accord/verify-ci.md'));
    expect(skill).not.toContain('drop/<t>');
    expect(skill).toContain('approved or done ticket cannot be deleted before it is dropped');
  });

  it('risk:regression the line on a Dropped reason nobody can read is the same in the command and in the committed workflow', () => {
    const said = 'Dropped reason cannot be read';
    const own = ownCopy.split('\n').filter((l) => l.includes(said));
    expect(own.length).toBe(ownAsks ? 0 : 1);
    for (const line of own) expect(echoMessage(line)).toBe(deletionLine('$gone_id', 'unreadable'));
  });
});
