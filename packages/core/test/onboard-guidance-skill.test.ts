// Phase 13 G4 (D-03, D-04; R34, R35, R43): the words the session says for the dashboard's setup items live in one shared reference, `/accord` passes its MCP servers to the dashboard,
// `/accord-onboard` says the tracker steps once and offers a first ticket from a tracker issue, and the design record declares the MCP detection a Claude Code only behaviour.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { setupSteps, trackerMcpMissing } from '../src/index.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const setup = read('../skills/shared/setup.md');
const accord = read('../skills/accord/SKILL.md');
const onboard = read('../skills/onboard/SKILL.md');
const design = read('../../../docs/design.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The paragraph of the design record that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};
/** The `loads:` entries of a SKILL.md frontmatter. */
const loads = (text: string): string[] => /^loads: \[(.*)\]$/m.exec(text)?.[1]?.split(', ') ?? [];

/** Every text the dashboard can print as a bracket item for a setup step, built by the same function the CLI calls. */
const itemTexts = (): string[] => {
  const texts = new Set<string>();
  for (const adapter of ['linear', 'jira', 'github-issues']) {
    expect(trackerMcpMissing(adapter, [])).toBe(true);
    for (const step of setupSteps({ adapter, mcpServers: [], untrusted: ['pr.command'], listed: false })) texts.add(step);
  }
  texts.add('team settings: /accord-config');
  return [...texts];
};

it('risk:regression /accord passes its MCP servers to the dashboard, says how the names are read, and loads the setup reference (D-04)', () => {
  expect(lacks(accord, ['`accord dashboard --suggestions` with `--mcp-servers <names>`','`mcp__`', '`none`', '`./setup.md`'])).toEqual([]);
  expect(loads(accord)).toContain('shared/setup.md');
  expect(loads(accord)).toEqual([...loads(accord)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
});

it('risk:regression every setup text the CLI prints appears verbatim in shared/setup.md (D-04)', () => {
  const texts = itemTexts();
  expect(texts.length).toBeGreaterThanOrEqual(5);
  expect(texts.filter((t) => !setup.includes(`[${t}]`))).toEqual([]);
});

it('risk:security the setup reference has the person run accord trust, never the session, and again after an upgrade or a changed command (D-04, T-13-41)', () => {
  const text = flat(setup);
  expect(lacks(text, ['Never run it', 'never allow a script for the person', 'runs `accord trust` again after an accord upgrade or when the script\'s command changes', 'command text'])).toEqual([]);
});

it('risk:regression the setup reference explains the people entry, the MCP server and the team settings item, and says nothing when no item is printed (D-04)', () => {
  const text = flat(setup);
  expect(lacks(text, ['The first ticket asks for initials', '`ids.md`','adds that tracker\'s MCP server to their coding agent', 'starts a new session', '`/accord-config`', 'say nothing about setup'])).toEqual([]);
});

it('risk:regression the once-only integration text names both Jira routes and says accord cannot check it (D-04, R35, T-13-42)', () => {
  const text = flat(setup);
  expect(
    lacks(text, [
      "switches on the tracker's own GitHub integration and its status automation",
      'accord cannot check',
      'Pull request merged',
      'Jira Cloud',
      'github.com',
      'company-managed',
      'self-hosted GitHub',
      'commit subject',
      '`{id}`',
      'Linear',
      'GitHub Issues',
    ]),
  ).toEqual([]);
  // The reference holds no claim that accord checked the integration.
  expect(text).not.toMatch(/accord (has )?checked the integration/i);
});

it('risk:regression the design record declares the MCP detection a Claude Code only behaviour, before the hooks paragraph (D-04, R43, T-13-54)', () => {
  const text = flat(paragraph('Tracker MCP detection (parity exception, Phase 13)'));
  expect(text, 'docs/design.md has no **Tracker MCP detection (parity exception, Phase 13).** paragraph').not.toBe('');
  expect(lacks(text, ['`--mcp-servers`', '`mcp__`', 'Claude Code', '`none`', 'Cursor', 'Codex', 'Copilot', 'spawns nothing'])).toEqual([]);
  const at = design.indexOf('**Tracker MCP detection (parity exception, Phase 13).**');
  expect(at).toBeGreaterThan(design.indexOf('**Agents.**'));
  expect(at).toBeLessThan(design.indexOf('**Hooks.**'));
});

it('risk:regression /accord-onboard loads the setup reference and says the tracker steps once when a tracker is set, writing nothing (D-04)', () => {
  expect(loads(onboard)).toContain('shared/setup.md');
  expect(loads(onboard)).toEqual([...loads(onboard)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const step = flat(onboard.slice(onboard.indexOf('\n8. '), onboard.indexOf('\n9. ')));
  expect(lacks(step, ['`accord config get tracker.adapter`', '`linear`, `jira` or `github-issues`', 'once', '`./setup.md`', 'accord cannot check', 'write nothing'])).toEqual([]);
  expect(onboard.indexOf('\n8. ')).toBeGreaterThan(0);
  expect(onboard.indexOf('whether to run `accord audit` now')).toBeGreaterThan(onboard.indexOf('\n9. '));
});

it('risk:regression /accord-onboard ends by offering a first ticket from a tracker issue when a tracker is set, besides a request (D-03)', () => {
  const last = flat(onboard.slice(onboard.lastIndexOf('\n9. ')));
  expect(lacks(last, ['`/accord <request>`', '`/accord <issue key or link>`', 'tracker is set', 'links the issue'])).toEqual([]);
});
