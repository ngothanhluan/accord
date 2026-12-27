// Phase 8.5 8.5-ac-20: docs/design.md says, for each agent, which command and which copy of the conventions it gets, and states every gap and parity exception of the product-text delivery.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_CHANNELS } from '../src/index.js';

const design = readFileSync(new URL('../../../docs/design.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const lines = design.split('\n');

/** The lines from the one starting with `start` up to, not including, the next line starting with `stop`. */
function part(start: string, stop: string): string {
  const from = lines.findIndex((l) => l.startsWith(start));
  expect(from, `docs/design.md has no ${start} paragraph`).toBeGreaterThanOrEqual(0);
  const to = lines.findIndex((l, i) => i > from && l.startsWith(stop));
  expect(to, `docs/design.md has no ${stop} after ${start}`).toBeGreaterThan(from);
  return lines.slice(from, to).join('\n');
}

describe('docs/design.md states the product-text channels (8.5-ac-20)', () => {
  it("risk:regression the design states each agent's channel and every gap of the product-text delivery (8.5-ac-20 D-07 D-19 D-26)", () => {
    const text = part('**Product text.**', '**Agents.**');
    const tableAt = text.split('\n').findIndex((l) => l === '| Agent | Gets | From | Conventions copy |');
    expect(tableAt, 'the channels table header is missing').toBeGreaterThanOrEqual(0);
    const rows = text
      .split('\n')
      .slice(tableAt)
      .filter((l) => l.startsWith('|'));

    for (const [name, channel] of Object.entries(AGENT_CHANNELS)) {
      // the first cell holds no backticks: the Routing table's own test counts every line that starts with a backtick cell between its two paragraphs
      const row = rows.find((r) => r.startsWith(`| ${name} `));
      expect(row, `no table row for ${name}`).toBeDefined();
      expect(row, `the row of ${name} lacks its command`).toContain(channel.command);
    }
    for (const who of ['the main session', 'the lane S session']) {
      const row = rows.find((r) => r.startsWith(`| ${who} `));
      expect(row, `no table row for ${who}`).toBeDefined();
      expect(row).toContain('accord anchor');
    }
    for (const name of ['accord-verifier', 'accord-debugger', 'accord-researcher']) {
      const row = rows.find((r) => r.startsWith(`| ${name} `));
      expect(row, `no table row for ${name}`).toBeDefined();
      expect(row, `the row of ${name} lacks its channel`).toContain('the SubagentStart hook only');
    }

    for (const phrase of [
      'depends on the last fetch of that clone',
      'lives on the working machine',
      'deferred and shown to the owner at verify',
      'nothing refuses a session that skipped it',
      "when the pull request's repository differs from origin's",
      'about 2 KB',
      'No agent source reads `accord/product/` by itself any more',
      'Cursor, Codex and Copilot',
      'through no channel',
    ])
      expect(text, `the Product text part lacks: ${phrase}`).toContain(phrase);
    // Phase 08.8 D-05, D-06: ticket text is line-checked by the two builders both channels share, so the design no longer names it as an unchecked gap
    expect(text).toMatch(/Ticket text \(R-12\) is line-checked too[\s\S]{0,1400}?`epicBlock` and `relatedParts`/);
    expect(text).not.toContain('delivered unchecked');

    const hooks = part('**Hooks.**', '## 10.');
    expect(hooks).toContain('`accord anchor` prints the same ruleset first on every tool but Claude Code');
    expect(hooks).toContain('the SubagentStart text is unchanged');
  });

  // Phase 14 D-02: the design states the delivery as built, the claim pin, the record of what was delivered and both grounds, and the parity exception of the in-session fallback; it no longer says the prose reads stay.
  it('risk:regression the design states the product delivery as built, with the claim pin, the Delivered record, both grounds and the parity exception (14-08 D-02 D-19)', () => {
    const text = part('**Product text.**', '**Agents.**');
    expect(text).not.toContain('999.51 removes');
    expect(text).not.toContain('stay in the executor, planner and reviewer agents');
    const delivery = text.split('\n').find((l) => l.startsWith('**Product delivery.**'));
    expect(delivery, 'the Product delivery paragraph is missing').toBeDefined();
    for (const phrase of [
      '`PRODUCT_RULES_FROM`',
      '0.32.0',
      '`Delivered: <id> <hash>[; <id> <hash>]...`',
      '`rests on: rule <id>`',
      '`rests on: Rejected "<quote>"`',
      'delivered-review.txt',
      'forged host line',
      'a candidate, a retired line, a tombstone and a rules domain file reach no channel',
    ])
      expect(delivery, `the Product delivery paragraph lacks: ${phrase}`).toContain(phrase);
    // the parity exception: another tool has no agent files, so the main session does the scout's or the verifier's work and the two rows hold on Claude Code only
    expect(text).toContain("on a tool with no accord agent files the main session does the scout's or the verifier's work");
    expect(text).toContain("the scout's row (the glossary and no rules) and the verifier's row (the ruleset alone) hold on Claude Code only");
    // the rows of the table say what each agent gets since the delivery
    const rows = text.split('\n').filter((l) => l.startsWith('|'));
    const row = (name: string): string => rows.find((r) => r.startsWith(`| ${name} `)) ?? '';
    expect(row('accord-executor')).toContain('the glossary and the rule index');
    expect(row('accord-scout')).toContain('no rules');
    expect(row('accord-critic')).toContain('the glossary and the rule index');
    expect(row('accord-reviewer')).toContain("the branch's change to the three files");
    expect(row('accord-foreign-reviewer')).toContain('no glossary and no rules');
  });

  // Phase 08.6 D-04, D-06: the design lists no auditor and says in one line what catches a criterion with two readings.
  it('risk:regression docs/design.md lists no auditor and says what catches a criterion with two readings (D-04 D-06)', () => {
    expect(design.match(/auditor/gi) ?? [], 'docs/design.md still names the auditor').toEqual([]);
    const agents = part('**Agents.**', '**Routing.**');
    expect(agents).toContain('`scout`, `critic`, `planner`, `discusser`, `executor`, `reviewer`, `final-reviewer`, `foreign-reviewer`, `judge`, `verifier`, `debugger`, and `researcher`');
    const line = lines.filter((l) => l.includes('a criterion with two readings is caught by the approach critic'));
    expect(line, 'one line of the design says what catches a criterion with two readings').toHaveLength(1);
    for (const phrase of ["the owner's approval of the short approach view", 'acceptance tests written red', 'once Phase 10 builds them'])
      expect(line[0], `the line lacks: ${phrase}`).toContain(phrase);
    // the line comes after the Stages table and before the paragraph on switching stages off
    expect(lines.indexOf(line[0] as string)).toBeGreaterThan(lines.findIndex((l) => l.startsWith('| verify | `verify.md` |')));
    expect(lines.indexOf(line[0] as string)).toBeLessThan(lines.findIndex((l) => l.startsWith('A team may switch `discuss`')));
  });
});
