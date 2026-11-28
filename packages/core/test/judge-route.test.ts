// Phase 10 D-11, 10-ac-15: the judge has a route key of its own. `models.judge` sets the model and effort of accord-judge.md (default sonnet, high, what it renders today); `models.reviewer` no longer changes it; `agents.judge`
// stays a schema error and the judge's file takes no addition (Phase 11 Security Ruling, T-10-13).
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { AGENT_DEFAULTS, agents, agentTargets, loadConfig, NO_ADDITIONS } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (over: Partial<AccordConfig> = {}): AccordConfig =>
  ({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'], ...over }) as AccordConfig;
const fileOf = (c: AccordConfig, name: string): string => agentTargets(c).find((f) => f.path === `.claude/agents/${name}.md`)?.text ?? '';
const frontmatter = (text: string): Record<string, unknown> => parse(text.split('---\n')[1] as string) as Record<string, unknown>;

const BASE = 'accord: "0.22.0"\nprofile: build\ntracker:\n  adapter: none\ndesign:\n  tokens: ""\nroles: [ba, dev]\nruntimes: [claude]\n';
const loadedFrom = (extra: string): { ok: boolean; pointers: string[] } => {
  const { config: loaded, findings } = loadConfig('accord/config.yml', BASE + extra);
  return { ok: loaded !== undefined, pointers: findings.map((f) => f.pointer ?? f.reason) };
};

describe('models.judge routes accord-judge.md (D-11 Ruling)', () => {
  it('risk:regression with no models.judge the judge renders sonnet and high, and the file routes to the judge key (10-ac-15, D-11)', () => {
    expect(AGENT_DEFAULTS.judge).toEqual({ model: 'sonnet', effort: 'high' });
    const fm = frontmatter(fileOf(config(), 'accord-judge'));
    expect(fm.model).toBe('sonnet');
    expect(fm.effort).toBe('high');
    expect(fm.tools).toBe('Read, Grep, Glob');
    expect(parse(agents['judge.md'].split('---\n')[1] as string)).toMatchObject({ route: 'judge' });
  });

  it('risk:regression models.judge sets the model and effort of accord-judge.md and changes no other agent file (10-ac-15, D-11)', () => {
    const plain = agentTargets(config());
    const routed = agentTargets(config({ models: { judge: { model: 'haiku', effort: 'low' } } }));
    const fm = frontmatter(fileOf(config({ models: { judge: { model: 'haiku', effort: 'low' } } }), 'accord-judge'));
    expect([fm.model, fm.effort]).toEqual(['haiku', 'low']);
    expect(routed.map((f) => f.path)).toEqual(plain.map((f) => f.path));
    const changed = routed.filter((f, i) => f.text !== plain[i]?.text).map((f) => f.path);
    expect(changed).toEqual(['.claude/agents/accord-judge.md']);
  });

  it('risk:regression models.reviewer no longer changes accord-judge.md, and still routes the reviewer and the foreign reviewer (10-ac-15, D-11)', () => {
    const over = config({ models: { reviewer: { model: 'opus', effort: 'max' } } });
    expect(fileOf(over, 'accord-judge')).toBe(fileOf(config(), 'accord-judge'));
    for (const name of ['accord-reviewer', 'accord-foreign-reviewer']) {
      const fm = frontmatter(fileOf(over, name));
      expect([name, fm.model, fm.effort]).toEqual([name, 'opus', 'max']);
    }
  });

  it('risk:regression models.judge is a valid key of accord/config.yml and an unknown model name for it is a schema error (10-ac-15, D-11)', () => {
    expect(loadedFrom('models:\n  judge: { model: haiku, effort: low }\n')).toEqual({ ok: true, pointers: [] });
    expect(loadedFrom('models:\n  judge: { model: sonnet }\n').ok).toBe(true);
    expect(loadedFrom('models:\n  judge: { model: gpt-4 }\n').ok).toBe(false);
  });
});

describe('the judge takes only a model and an effort (Phase 11 Security Ruling, T-10-13)', () => {
  it('risk:security agents.judge is still a schema error, with a tools entry or any other, and the judge file takes no addition (T-10-13)', () => {
    for (const body of ['  judge: { tools: [Bash] }\n', '  judge: { skills: [a] }\n', '  judge: { mcp: [docs] }\n']) {
      const got = loadedFrom('agents:\n' + body);
      expect(got.ok, body).toBe(false);
      expect(got.pointers.some((p) => p.startsWith('/agents')), body + JSON.stringify(got.pointers)).toBe(true);
    }
    expect(NO_ADDITIONS).toContain('judge.md');
    // an addition written for the reviewer, or a model for the judge, never puts a tool, a server or a skill on the judge
    const loaded = config({ models: { judge: { model: 'opus', effort: 'max' } }, agents: { reviewer: { mcp: ['docs'], skills: ['x'], tools: ['WebFetch'] } } });
    const fm = frontmatter(fileOf(loaded, 'accord-judge'));
    expect(fm.tools).toBe('Read, Grep, Glob');
    expect(fm.skills).toBeUndefined();
    expect(fm.mcpServers).toBeUndefined();
  });
});
