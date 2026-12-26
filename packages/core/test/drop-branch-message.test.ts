// The message the CI workflow and the verify skill give about a deleted approved or done ticket names the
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

  it('risk:regression the verify skill shows the same clause and keeps its guard phrase', () => {
    const skill = flat(read('packages/core/skills/accord/verify-ci.md'));
    expect(skill).toContain(
      'run accord drop <t>, merge the pull request of the branch accord drop <t> pushes, merge the default branch into this branch and push',
    );
    expect(skill).not.toContain('drop/<t>');
    expect(skill).toContain('approved or done ticket cannot be deleted before it is dropped');
  });

  it('risk:regression the verify skill message equals the message of the command with the id read as <t>', () => {
    const skill = flat(read('packages/core/skills/accord/verify-ci.md'));
    const start = skill.indexOf('<t>: an approved or done ticket');
    expect(start).toBeGreaterThanOrEqual(0);
    const endMark = 'into this branch and push';
    const tail = skill.slice(start);
    const shown = tail.slice(0, tail.indexOf(endMark) + endMark.length);
    expect(shown).toBe(deletionLine('<t>', 'not-dropped'));
  });
});
