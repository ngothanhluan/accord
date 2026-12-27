// The discuss stage has an agent of its own, `accord-discusser`. It renders on the planner's route with the planner's additions, except every tool that writes a file or runs a command: it is told to write no
// file, so no spelling of an addition may give it a way to.
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { agentsProblems, agentTargets, loadConfig } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (over: Partial<AccordConfig> = {}): AccordConfig =>
  ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'], ...over }) as AccordConfig;
const fileOf = (c: AccordConfig, name: string): string => agentTargets(c).find((f) => f.path === `.claude/agents/${name}.md`)?.text ?? '';
const frontmatter = (text: string): Record<string, unknown> => parse(text.split('---\n')[1] as string) as Record<string, unknown>;
const toolsOf = (c: AccordConfig, name: string): string => String(frontmatter(fileOf(c, name)).tools);
const planner = (tools: string[]): AccordConfig => config({ agents: { planner: { tools } } });

const OWN = 'Read, Grep, Glob';
const PLANNER_OWN = 'Read, Grep, Glob, Write, Edit';

describe('accord-discusser holds no built-in tool that writes or runs a command', () => {
  it('risk:security the rendered file names Read, Grep and Glob, and of the added tools only one that writes nothing', () => {
    expect(frontmatter(fileOf(config(), 'accord-discusser'))).toMatchObject({ name: 'accord-discusser', tools: OWN });
    const c = planner(['WebFetch', 'Write', 'Edit(docs/**)', 'MultiEdit, WebSearch']);
    expect(toolsOf(c, 'accord-discusser')).toBe(OWN + ', WebFetch');
  });

  // Each entry is one the planner takes, so its file gains it; the discusser's file never does.
  for (const entry of ['Write(x)', 'write', 'Edit, WebSearch', 'WebFetch(domain:a.example), Write(y)']) {
    it(`risk:security the entry ${JSON.stringify(entry)} reaches the planner and not the discusser`, () => {
      const c = planner([entry]);
      expect(toolsOf(c, 'accord-discusser')).toBe(OWN);
      expect(toolsOf(c, 'accord-planner')).toContain(entry);
      expect(agentsProblems(c)).toEqual([]);
    });
  }

  // Claude Code documents a comma-separated `tools:` line. What it does with a space, a second `)` or a `*` there is not tested, so the discusser reads an entry in those ways as well.
  // `Wr(x)ite()` is read as Write once its groups are closed up, and stays out too.
  for (const entry of ['Read(a) Write(b)', 'Read(x(y), Write, z)', 'Read(a) Bash(b)', 'Read(a) * (b)', 'Wr(x)ite()']) {
    it(`risk:security the entry ${JSON.stringify(entry)}, which can be read as naming a tool that writes, runs or is every tool, stays out of the discusser`, () => {
      expect(toolsOf(planner([entry]), 'accord-discusser')).toBe(OWN);
    });
  }

  it('risk:security a specifier that only mentions a write tool is one Read rule and reaches the discusser', () => {
    expect(toolsOf(planner(['Read(a, Write)', 'Read(docs/write.md)', 'mcp__docs__write']), 'accord-discusser')).toBe(OWN + ', Read(a, Write), Read(docs/write.md), mcp__docs__write');
  });

  it('risk:security NotebookEdit is refused by name and stands in neither file, as today', () => {
    const c = planner(['NotebookEdit']);
    expect(agentsProblems(c).map((p) => p.entry)).toEqual(['NotebookEdit']);
    expect(toolsOf(c, 'accord-planner')).toBe(PLANNER_OWN);
    expect(toolsOf(c, 'accord-discusser')).toBe(OWN);
  });

  it('risk:security the planner lock on commands holds for the discusser', () => {
    for (const entry of ['Bash', 'Bash(git log *)', 'PowerShell', 'WebFetch, Bash']) {
      const c = planner([entry]);
      expect(agentsProblems(c).map((p) => p.entry), entry).toEqual([entry]);
      expect(toolsOf(c, 'accord-planner'), entry).toBe(PLANNER_OWN);
      expect(toolsOf(c, 'accord-discusser'), entry).toBe(OWN);
    }
  });
});

describe('accord-discusser takes the planner route', () => {
  it('risk:regression models.planner sets the model and effort of both files', () => {
    for (const name of ['accord-planner', 'accord-discusser']) {
      expect(frontmatter(fileOf(config(), name)), name).toMatchObject({ model: 'opus', effort: 'high' });
      expect(frontmatter(fileOf(config({ models: { planner: { model: 'sonnet', effort: 'medium' } } }), name)), name).toMatchObject({ model: 'sonnet', effort: 'medium' });
    }
  });

  it('risk:regression no key of the config names the discusser', () => {
    const base = 'accord: "0.22.0"\nprofile: build\ntracker:\n  adapter: none\ndesign:\n  tokens: ""\nroles: [ba, dev]\nruntimes: [claude]\n';
    for (const added of ['models:\n  discusser: { model: opus }\n', 'agents:\n  discusser: { skills: [a] }\n']) {
      expect(loadConfig('accord/config.yml', base + added).config, added).toBeUndefined();
    }
  });
});
