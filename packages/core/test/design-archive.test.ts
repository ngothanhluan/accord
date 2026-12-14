// The design record and the release notes say what the archive is and what a team does before upgrading; the notes of a release that is not out name no private planning id.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const changelog = read('CHANGELOG.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** The paragraph that opens with `**Archive.**`, up to the next blank line; empty when there is none. */
const archivePassage = (): string => {
  const start = design.indexOf('**Archive.**');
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

describe('the design record of the archive', () => {
  it('risk:regression the folder block lists archive/<id>.md and archive/<id>/', () => {
    const block = design.slice(design.indexOf('```\naccord/'), design.indexOf('```', design.indexOf('```\naccord/') + 4));
    expect(block).toContain('archive/<id>.md');
    expect(block).toContain('archive/<id>/');
  });

  it('risk:regression the passage names the command, the rename-only branch, the selection and the three holds', () => {
    const text = archivePassage();
    expect(text, 'docs/design.md has no **Archive.** paragraph').not.toBe('');
    for (const needed of [
      '`accord archive`',
      'renames only',
      'a branch of its own',
      '`closed`',
      '`dropped`',
      '`archived`',
      'done by its records',
      'location means finished',
      'unanswered `Proposed:` line',
      'parent epic that is not closed or dropped',
      'a dropped ticket a live ticket depends on',
    ])
      expect(text, needed).toContain(needed);
  });

  it('risk:regression the passage says an epic moves with its finished children, the CI pass for an intact move and what reads archive files', () => {
    const text = archivePassage();
    for (const needed of [
      'closed or dropped epic moves in the same commit as its finished children',
      'byte-identical move',
      '`accord upgrade`',
      '`accord show`',
      '`accord related`',
      'duplicate check',
      '`depends_on`',
      'claim-branch',
    ])
      expect(text, needed).toContain(needed);
  });

  it('risk:regression the passage says the reminder counts from last activity, that nothing archives on its own, and holds no planning id', () => {
    const text = archivePassage();
    for (const needed of ['`archive_after_days`', '`archive-due`', 'last activity', 'Nothing archives on its own', 'no hook, session step, gate or audit fix runs `accord archive`'])
      expect(text, needed).toContain(needed);
    expect(text).not.toMatch(/\bD-\d+|\bOD-\d+|\bPhase \d|999\.\d+/);
  });
});

describe('the release notes of the archive', () => {
  it('risk:regression CHANGELOG.md has the 0.35.0 release section (the Unreleased section before the release) with New, Changes to watch and Fixes in that order', () => {
    // 0.35.0 is released: count its heading alone, since a later `## Unreleased` section sits above it
    expect(changelog.match(/^## 0\.35\.0 — .*$/gm)?.length).toBe(1);
    const heads = unreleased()
      .split('\n')
      .filter((l) => l.startsWith('### '));
    expect(heads).toEqual(['### New', '### Changes to watch', '### Fixes']);
  });

  it('risk:regression New names the command, the status value, the readers, the audit gap and the keys', () => {
    const text = part('New');
    for (const needed of ['`accord archive`', '`status: closed`', '`accord show`', '`accord related`', 'duplicate check', 'depends_on', '`archive-due`', '`archive_after_days`', '`commits.subjects.archive`']) expect(text, needed).toContain(needed);
  });

  it('risk:regression Changes to watch says to run accord upgrade, that an older pin refuses the new text, and that archived tickets leave status and the dashboard', () => {
    const text = part('Changes to watch');
    for (const needed of ['`accord upgrade`', 'older accord', 'schema', '`status: closed`', '`accord status`', 'dashboard', '`archived`']) expect(text, needed).toContain(needed);
  });

  it('risk:security the Unreleased section names no decision number, Phase number or private planning id', () => {
    const text = unreleased();
    expect(text.length, 'no Unreleased section').toBeGreaterThan(100);
    expect(text).not.toMatch(/\bD-\d+/);
    expect(text).not.toMatch(/\bPhase \d/);
    expect(text).not.toMatch(/999\.\d+/);
    expect(text).not.toMatch(/\bOD-\d+|\bP16-\d+|\bT-16-\d+/);
  });
});
