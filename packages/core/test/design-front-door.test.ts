// The design record declares the setup plugin as a Claude Code parity exception and names every fact a reader needs: the three names, where the
// version comes from, that an installed copy keeps it, that the plugin never upgrades accord, and what the other runtimes do instead.
// The helpers follow design-agents-ext.test.ts (copied, not imported).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const design = read('../../../docs/design.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The paragraph that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};

const NAME = 'Front door (parity exception, Phase 13)';

it('risk:regression the design record holds one front-door paragraph in the workflow layer section (D-10, D-12)', () => {
  expect(design.match(/Front door \(parity exception, Phase 13\)/g) ?? []).toHaveLength(1);
  const at = design.indexOf(`**${NAME}.**`);
  expect(at, 'docs/design.md has no front-door paragraph').toBeGreaterThan(design.indexOf('## 9. Workflow layer'));
  expect(at).toBeLessThan(design.indexOf('## 10. Decisions log'));
});

it('risk:regression the front-door paragraph names the marketplace, the plugin, the skill, the version source and the upgrade path (D-10, D-12)', () => {
  const door = flat(paragraph(NAME));
  expect(door, 'docs/design.md has no front-door paragraph').not.toBe('');
  expect(
    lacks(door, [
      '`accord-install`',
      '`accord-setup`',
      '`add-accord`',
      '`/accord-setup:add-accord`',
      '`accord init`',
      '`npm run gen`',
      'packages/cli/package.json',
      '`/accord-upgrade`',
      '`/accord-onboard`',
      '`npx --yes @accord-dev/accord@<version> init`',
    ]),
  ).toEqual([]);
});

it('risk:regression the front-door paragraph says Claude Code only, that an installed copy keeps its version and that the plugin never upgrades accord (D-10, D-12)', () => {
  const door = flat(paragraph(NAME));
  expect(door).toContain('Claude Code only');
  expect(door).toContain('does not update a third-party marketplace');
  expect(door).toContain('an installed copy keeps its version');
  expect(door).toContain('refuses it on the pin');
  expect(door).toContain('never upgrades accord');
  expect(door).toContain('Cursor, Codex and Copilot');
  expect(door).toContain("the README's");
});
