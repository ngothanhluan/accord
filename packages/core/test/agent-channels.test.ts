// Phase 8.5 D-04, 8.5-ac-18: an agent told to read the product files on its own is outside the checked CLI delivery, so every agent source that names them needs a CLI channel that carries the
// conventions, on every tool. No agent source reads the product files by itself any more (the brief, the related files and the review package carry them), and this test fails on any new one.
import { describe, expect, it } from 'vitest';
import { AGENT_CHANNELS, agents, EPIC_ROLES, ROLE_BLOCKS, skillTargets } from '../src/index.js';
import type { AccordConfig, BlockKind, ProductRole } from '../src/index.js';

const config = (over: Partial<AccordConfig> = {}): AccordConfig =>
  ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'], ...over }) as AccordConfig;

/** A source names the product files when it holds `accord/product/` or the relative `product/` the reviewer's own prose uses. */
const NAMES_PRODUCT = /\bproduct\//;

/** The agents rendered from one source, by the source's own rendered name: the final reviewer from the reviewer's, and (Phase 11 D-07) each UI variant from the executor's or the reviewer's. */
const RENDERED_FROM: Readonly<Record<string, readonly string[]>> = {
  'accord-reviewer': ['accord-reviewer', 'accord-final-reviewer', 'accord-reviewer-ui', 'accord-final-reviewer-ui'],
  'accord-executor': ['accord-executor', 'accord-executor-ui'],
};

/** The blocks a role's duty needs from its channel: the roles that build code follow the glossary and the business rules as well as the conventions. */
const needs = (role: ProductRole): BlockKind[] => (['executor', 'fix-executor', 'planner', 'reviewer', 'judge'].includes(role) ? ['conventions', 'glossary', 'rules'] : ['conventions']);

/**
 * The rendered names (`accord-<key>`) of the sources that name the product files and have no CLI channel whose role's blocks hold every block that role's duty needs. A key may carry its `.md`, as the generated `agents`
 * map does. A reviewer or executor source that reads product files makes every agent rendered from it count too (`RENDERED_FROM`).
 */
function uncovered(sources: Readonly<Record<string, string>>): string[] {
  const names = Object.entries(sources)
    .filter(([, text]) => NAMES_PRODUCT.test(text))
    .flatMap(([key]) => {
      const name = 'accord-' + key.replace(/\.md$/, '');
      return RENDERED_FROM[name] ?? [name];
    });
  return names.filter((name) => {
    const channel = (AGENT_CHANNELS as Record<string, { command: string; role: keyof typeof ROLE_BLOCKS } | undefined>)[name];
    return channel === undefined || !needs(channel.role).every((kind) => ROLE_BLOCKS[channel.role].includes(kind));
  });
}

describe('every agent that reads product files has a CLI channel (08.5-09)', () => {
  it('risk:regression the coverage test fails on an agent that reads product files with no CLI channel (8.5-ac-18 D-04)', () => {
    expect(uncovered({ researcher: 'Read `accord/product/` before you start.' })).toEqual(['accord-researcher']);
    expect(uncovered({ verifier: 'follow accord/product/conventions.md' })).toEqual(['accord-verifier']);
    // a source naming no product path is never listed
    expect(uncovered({ researcher: 'Look up the library and report its facts.' })).toEqual([]);
  });

  it('risk:regression every agent that reads product files has a CLI channel after this phase (8.5-ac-18 D-04)', () => {
    expect(uncovered(agents)).toEqual([]);
    expect(Object.keys(AGENT_CHANNELS).sort()).toEqual(
      ['accord-critic', 'accord-discusser', 'accord-executor', 'accord-executor-ui', 'accord-final-reviewer', 'accord-final-reviewer-ui', 'accord-foreign-reviewer', 'accord-judge', 'accord-planner', 'accord-reviewer', 'accord-reviewer-ui', 'accord-scout'],
    );
    // each channel's command is something a rendered skill file of some tool tells a session to run
    const rendered = skillTargets({ ...config(), runtimes: ['claude', 'codex', 'cursor', 'copilot'] })
      .filter((f) => f.path.endsWith('.md'))
      .map((f) => f.text.replace(/\s+/g, ' '));
    for (const [name, channel] of Object.entries(AGENT_CHANNELS))
      expect(
        rendered.some((t) => t.includes(channel.command)),
        `${name}: no rendered skill file names \`${channel.command}\``,
      ).toBe(true);
  });

  it('risk:regression the related file of accord-discusser is the planner\'s and it gets the epic block', () => {
    expect(AGENT_CHANNELS['accord-discusser']).toEqual({ command: 'accord related <id> --for planner', role: 'planner' });
    expect(EPIC_ROLES).toContain('accord-discusser');
  });

  it('risk:regression the UI variants have the channels and the epic role of the agents they render from (11-ac-8, D-07)', () => {
    expect(AGENT_CHANNELS['accord-executor-ui']).toEqual({ command: 'accord brief', role: 'executor' });
    expect(AGENT_CHANNELS['accord-reviewer-ui']).toEqual({ command: 'accord review-package', role: 'reviewer' });
    // each channel carries the conventions, so the UI agents get them through the CLI, as the agents they render from do
    for (const name of ['accord-executor-ui', 'accord-reviewer-ui'])
      expect(ROLE_BLOCKS[(AGENT_CHANNELS[name] as { role: keyof typeof ROLE_BLOCKS }).role], name).toContain('conventions');
    // a reviewer or executor source that names the product files counts for its UI variant
    expect(uncovered({ executor: 'Read `accord/product/` before you start.' })).toEqual([]);
    expect(EPIC_ROLES).toContain('accord-reviewer-ui');
    expect(EPIC_ROLES).not.toContain('accord-executor-ui'); // the executor never gets the epic block
  });

  it('risk:regression the executor source no longer reads accord/product/ and its channel carries the conventions, the glossary and the business rules (14-05 D-02)', () => {
    expect(agents['executor.md']).not.toContain('accord/product/');
    for (const name of ['accord-executor', 'accord-executor-ui'])
      for (const kind of ['conventions', 'glossary', 'rules'] as const) expect(ROLE_BLOCKS[(AGENT_CHANNELS[name] as { role: keyof typeof ROLE_BLOCKS }).role], `${name}: ${kind}`).toContain(kind);
    expect(ROLE_BLOCKS['fix-executor']).toEqual(expect.arrayContaining(['conventions', 'glossary', 'rules']));
    // the planner source no longer reads the folder either: its related file carries the conventions, the glossary, the business rules and the Rejected lines
    expect(agents['planner.md']).not.toContain('accord/product/');
    expect(ROLE_BLOCKS.planner).toEqual(expect.arrayContaining(['conventions', 'glossary', 'rules', 'rejected']));
  });

  it('risk:regression no agent source names the product folder by any path and every agent whose duty needs product text has a channel carrying it (14-07 D-02)', () => {
    // neither the absolute folder nor the relative name the reviewer used to hold
    for (const [key, text] of Object.entries(agents)) {
      expect(text, key).not.toContain('accord/product/');
      expect(NAMES_PRODUCT.test(text), key).toBe(false);
    }
    // the reviewer's package and the judge's file carry the three files, so the reviewer's duty line points at the package
    for (const name of ['accord-reviewer', 'accord-final-reviewer', 'accord-reviewer-ui', 'accord-final-reviewer-ui', 'accord-judge'])
      for (const kind of ['conventions', 'glossary', 'rules'] as const) expect(ROLE_BLOCKS[(AGENT_CHANNELS[name] as { role: keyof typeof ROLE_BLOCKS }).role], `${name}: ${kind}`).toContain(kind);
    expect(ROLE_BLOCKS['lane-s-session']).toEqual(expect.arrayContaining(['conventions', 'glossary', 'rules', 'rejected']));
    // the foreign reviewer has no ticket, so no glossary and no rules reach it (decision 7)
    expect(ROLE_BLOCKS['foreign-reviewer']).toEqual(['conventions', 'changed']);
    expect(agents['reviewer.md']).toContain('conventions, glossary and business rules');
  });
});
