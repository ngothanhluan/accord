// The limits the design states on purpose, so that a team knows what it still has to check itself: what catches a criterion with two
// readings, what the researcher can reach, when an arrow counts as the owner's mark, when a gate run leaves no log for the pane, who can
// allow a script, what lint leaves unjudged, the one change a done ticket takes and the lens name that another job uses.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const readme = read('../../../README.md');

/** The one line of a text that starts with `start`. */
function paragraph(text: string, start: string): string {
  const found = text.split('\n').filter((l) => l.startsWith(start));
  expect(found, `one line starts with ${start}`).toHaveLength(1);
  return found[0] as string;
}

const missing = (body: string, phrases: string[]): string[] => phrases.filter((p) => !body.includes(p));

describe('docs/design.md states what accord does not do', () => {
  it("risk:regression a criterion with two readings is caught by the owner's approval, not by the critic, and no red-first test is announced", () => {
    expect(paragraph(design, 'The intent stage has no audit step')).toContain("a criterion with two readings is caught by the owner's approval of the short approach view");
    expect(design).not.toContain('caught by the approach critic');
    expect(design).not.toMatch(/once Phase \d+ builds them/);
  });

  it('risk:regression the researcher inherits every connected MCP server, writing ones included, and the reason is given', () => {
    expect(
      missing(paragraph(design, '**Agents.**'), [
        'the researcher inherits every connected MCP server, those that can write included',
        "a list of allowed tools would cut off a team's own documentation server",
        'a write through a write-capable MCP tool is not prevented',
      ]),
    ).toEqual([]);
  });

  it('risk:regression a line ending in the arrow and a ticket id counts as decided, in the design and the README, and is not shown at verify', () => {
    const limit = ['ends in ` → <id>` or ` → #<n>` naming a ticket that exists counts as decided', 'even when the arrow was meant as prose', 'is not shown at verify'];
    const marks = design.split('\n').find((l) => l.includes('deferred item\'s ledger line as a trailing mark')) ?? '';
    expect(missing(marks, limit)).toEqual([]);
    expect(missing(paragraph(readme, '| `accord deferred <id>` |'), limit)).toEqual([]);
  });

  it('risk:regression a gate run writes no log for the pane when CI is set to anything but nothing, 0 or false', () => {
    expect(missing(paragraph(design, '**Panel.**'), ['With `CI` set to anything but nothing, `0` or `false` (`no` and `FALSE` count too), a gate run writes no log for the pane'])).toEqual([]);
  });

  it('risk:regression accord trust does not check who runs it, the record holds no name, and the reason about the tests is weaker in two places', () => {
    expect(
      missing(paragraph(design, '**Script trust.**'), [
        '`accord trust` does not check who runs it',
        'the record holds the time of the allow but no name',
        'Only text that a session reads tells it not to',
        'requiring a person would block an unattended set-up',
        'That reason is weaker in two places, and the risk is accepted there too',
        "`ui.screenshots` for a ticket with a `ui_repo` runs code of another repository, which this repository's tests do not run",
        '`tracker.command` (on `accord status`) and `audit.command` (on `accord audit`) also run in a checkout opened only to look, where no test has run',
      ]),
    ).toEqual([]);
  });

  it('risk:regression lint does not judge every missing check, and the design says what the audit lists for test:, path: and a bare name', () => {
    const body = paragraph(design, '`accord audit` also reads the code already in the repository');
    expect(
      missing(body, [
        'whose target is written `path:` or `test:`, or is a bare one that is path-shaped, and names no tracked path',
        'Lint does not judge a `test:` target, and gives no warning for a missing file named without a folder and without `path:`',
        'the audit lists a missing `test:` or `path:` target with or without its folder, and names a missing bare file without a folder only in the fact `enforced-by-rules`',
      ]),
    ).toEqual([]);
  });

  it('risk:regression a done ticket takes one change, a mark on a deferred item, and no paragraph says its files are never edited', () => {
    expect(
      missing(paragraph(design, '**Done gate.**'), [
        'One change to a done ticket passes',
        'a mark (` → <id>`, ` → #<n>` or ` → declined`) added at the end of an item of its `## Deferred` list that has none',
        'The gate cannot tell whether the owner agreed to it',
        'judges the id in a mark by its shape only',
      ]),
    ).toEqual([]);
    const answers = paragraph(design, "`accord audit` also reports accord's own setup");
    expect(missing(answers, ['until a person adds one of the three marks to its line, which is that one change'])).toEqual([]);
    expect(answers).not.toContain('because the files of a done ticket are not edited');
  });

  it('risk:regression threads is no reserved lens name, and the design says why another name is better', () => {
    expect(
      missing(paragraph(design, '**Lenses.**'), [
        '`threads` is not one of them, although the re-review reviewer of the pull request review goes by it',
        "can mix with that job's, so give it another name",
      ]),
    ).toEqual([]);
  });
});
