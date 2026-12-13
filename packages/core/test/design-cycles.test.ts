// The design record and the release notes say what a cycle is, what the commands do and which goal epics a close leaves; the notes of a release that is not out name no private planning id.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const changelog = read('CHANGELOG.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** The paragraph that opens with `**Cycles.**`, up to the next blank line; empty when there is none. */
const cyclesPassage = (): string => {
  const start = design.indexOf('**Cycles.**');
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return flat(design.slice(start, end < 0 ? undefined : end));
};

/** The `## 0.35.0 — <date>` section of CHANGELOG.md, or `## Unreleased` before the release; empty when there is none. */
const unreleased = (): string => {
  let start = changelog.indexOf('\n## 0.35.0 — ');
  if (start < 0) start = changelog.indexOf('\n## Unreleased\n');
  if (start < 0) return '';
  const end = changelog.indexOf('\n## ', start + 1);
  return changelog.slice(start + 1, end < 0 ? undefined : end);
};

/** One `### <name>` part of the Unreleased section, whitespace collapsed. */
const part = (name: string): string => {
  const text = unreleased();
  const start = text.indexOf(`### ${name}\n`);
  if (start < 0) return '';
  const end = text.indexOf('\n### ', start + 1);
  return flat(text.slice(start, end < 0 ? undefined : end));
};

describe('the design record of cycles', () => {
  it('risk:regression the folder block lists cycles/<name>.md', () => {
    const block = design.slice(design.indexOf('```\naccord/'), design.indexOf('```', design.indexOf('```\naccord/') + 4));
    expect(block).toContain('cycles/<name>.md');
  });

  it('risk:regression the passage names the four keys, the lint rule, the current cycle, the unplanned list and the two commands', () => {
    const text = cyclesPassage();
    expect(text, 'docs/design.md has no **Cycles.** paragraph').not.toBe('');
    for (const needed of [
      '`accord/cycles/<name>.md`',
      '`name`, `start`, `end` and `goals`',
      '`lint.cycle-file`',
      'the current cycle',
      'CYCLE block',
      '`accord status`',
      'unplanned work',
      'never warned',
      '`accord cycle start`',
      '`accord cycle close`',
      '`--done`',
      '`--carry`',
      '`--drop`',
    ])
      expect(text, needed).toContain(needed);
  });

  it('risk:regression the passage names the report, where its claim times come from, the cycle-carried line, goal epics and the archive read', () => {
    const text = cyclesPassage();
    for (const needed of [
      '`## Report`',
      'author time of the claim commit',
      'first commit that added a file under the ticket\'s folder',
      '`cycle-carried`',
      '`## Done when`',
      '`done_when`',
      'reads archived tickets',
    ])
      expect(text, needed).toContain(needed);
  });

  it('risk:regression the passage says a goal closed or dropped at a close moves with its finished children, and that a goal epic carrying approved_hash, verified or ac_hash is left, named and moved at the next archive', () => {
    const text = cyclesPassage();
    for (const needed of [
      'moves to `accord/archive/` with its finished children in the close pull request',
      '`approved_hash`',
      '`verified`',
      '`ac_hash`',
      'left in `accord/tickets/`',
      'named',
      'next `accord archive`',
      'deletion check',
      'byte-identically',
    ])
      expect(text, needed).toContain(needed);
  });

  it('risk:security the passage holds no planning id', () => {
    const text = cyclesPassage();
    expect(text).not.toBe('');
    expect(text).not.toMatch(/\bD-\d+|\bOD-\d+|\bP16-\d+|\bPhase \d|999\.\d+/);
  });
});

describe('the release notes of cycles', () => {
  it('risk:regression New names the two commands, the CYCLE block, the status line, the done-when section and key, the audit line and the subject key', () => {
    const text = part('New');
    for (const needed of ['`accord cycle start`', '`accord cycle close`', 'CYCLE block', '`accord status`', '`## Done when`', '`done_when`', '`cycle-carried`', '`commits.subjects.cycle`']) expect(text, needed).toContain(needed);
  });

  it('risk:regression Changes to watch says an older pin refuses commits.subjects.cycle and ignores accord/cycles/', () => {
    const text = part('Changes to watch');
    for (const needed of ['older accord', '`commits.subjects.cycle`', 'schema', '`accord/cycles/`']) expect(text, needed).toContain(needed);
  });

  it('risk:security the Unreleased section still names no decision number, Phase number or private planning id after the cycle lines', () => {
    const text = unreleased();
    expect(text.length, 'no Unreleased section').toBeGreaterThan(100);
    expect(text).not.toMatch(/\bD-\d+/);
    expect(text).not.toMatch(/\bPhase \d/);
    expect(text).not.toMatch(/999\.\d+/);
    expect(text).not.toMatch(/\bOD-\d+|\bP16-\d+|\bT-16-\d+/);
  });
});
