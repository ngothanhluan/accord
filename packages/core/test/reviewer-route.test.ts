// Phase 17 D-05, D-06 (17-03): the nested reviewer keys validate, and one pure function resolves model and effort per field by
// trigger > lens > lane > models.<route> > default.
import { describe, expect, it } from 'vitest';
import { AGENT_DEFAULTS, LENS_DEFAULTS, loadConfig, packageTriggers, reviewerDispatchLine, reviewerRoute } from '../src/index.js';
import type { AccordConfig, ReviewerAt } from '../src/index.js';

const BASE = ['accord: "1.0.0"', 'profile: maintain', 'tracker:', '  adapter: none', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]', ''].join('\n');
const load = (models: string): { config: AccordConfig | undefined; findings: { pointer?: string }[] } => {
  const r = loadConfig('accord/config.yml', BASE + 'models:\n' + models);
  return { config: r.config as AccordConfig | undefined, findings: r.findings };
};
const cfgOf = (models: unknown): Pick<AccordConfig, 'models'> => ({ models: models as AccordConfig['models'] });

describe('risk:parsing the nested reviewer keys in config.yml', () => {
  it('a lane key validates and wins over the default, the effort falling through', () => {
    const { config, findings } = load('  reviewer:\n    lane:\n      L: { model: opus }\n');
    expect(findings).toEqual([]);
    const pick = reviewerRoute(config, { route: 'reviewer', lane: 'L' });
    expect(pick.model).toBe('opus');
    expect(pick.effort).toBe('medium');
    expect(pick.why).toEqual(['model: lane models.reviewer.lane.L.model = opus', 'effort: default AGENT_DEFAULTS.reviewer = medium']);
  });

  it('accepts a nested-only reviewer route, a lens, a trigger, and the final route with lane and trigger', () => {
    const text =
      '  reviewer:\n    lens:\n      security: { model: opus }\n      my-lens: { model: haiku, effort: low }\n    trigger:\n      sensitive: { model: opus, effort: high }\n' +
      '  reviewer.final:\n    lane:\n      M: { model: opus, effort: high }\n    trigger:\n      security: { model: opus }\n';
    expect(load(text).findings).toEqual([]);
  });

  it('keeps today: a route with a model, or a model and effort, still validates; other routes still need a model', () => {
    expect(load('  reviewer: { model: opus, effort: high }\n  reviewer.final: { model: sonnet }\n  executor: { model: sonnet }\n').findings).toEqual([]);
    expect(load('  executor: { effort: high }\n').findings.length).toBeGreaterThan(0);
    expect(load('  reviewer: { effort: high }\n').findings.length).toBeGreaterThan(0);
  });

  it.each([
    ['lane S', '  reviewer:\n    lane:\n      S: { model: opus }\n'],
    ['an unknown trigger', '  reviewer:\n    trigger:\n      other: { model: opus }\n'],
    ['a lens under the final route', '  reviewer.final:\n    lens:\n      security: { model: opus }\n'],
    ['a leaf with no model', '  reviewer:\n    lane:\n      L: { effort: high }\n'],
    ['an upper-case lens name', '  reviewer:\n    lens:\n      Security: { model: opus }\n'],
    ['a model outside the pattern', '  reviewer:\n    lane:\n      L: { model: gpt-5 }\n'],
    ['an effort outside the enum', '  reviewer:\n    trigger:\n      security: { model: opus, effort: turbo }\n'],
    ['an unknown key beside lens', '  reviewer:\n    model: opus\n    persona: strict\n'],
    ['a lane key under a lane leaf', '  reviewer:\n    lane:\n      L: { model: opus, lane: { M: { model: opus } } }\n'],
  ])('refuses %s', (_name, text) => {
    expect(load(text).findings.length).toBeGreaterThan(0);
  });
});

// Every combination of the four configured levels, per field. The value at a level is its own name, so the pick names the level.
describe('risk:calculation the precedence table, per field', () => {
  const LEVELS = ['trigger', 'lens', 'lane', 'route'] as const;
  const at: ReviewerAt = { route: 'reviewer', lens: 'security', lane: 'L', triggers: ['sensitive'] };
  const model = { trigger: 'opus', lens: 'sonnet', lane: 'haiku', route: 'claude-opus-4-5' } as const;
  const effort = { trigger: 'max', lens: 'xhigh', lane: 'high', route: 'low' } as const;
  const build = (present: readonly (typeof LEVELS)[number][], field: 'model' | 'effort'): Pick<AccordConfig, 'models'> => {
    const leaf = (l: (typeof LEVELS)[number]): Record<string, string> => ({ [field]: (field === 'model' ? model : effort)[l] });
    const reviewer: Record<string, unknown> = {};
    if (present.includes('route')) Object.assign(reviewer, leaf('route'));
    if (present.includes('lane')) reviewer.lane = { L: leaf('lane') };
    if (present.includes('lens')) reviewer.lens = { security: leaf('lens') };
    if (present.includes('trigger')) reviewer.trigger = { sensitive: leaf('trigger') };
    return cfgOf({ reviewer });
  };
  const combos = Array.from({ length: 16 }, (_, n) => LEVELS.filter((_l, i) => (n >> i) % 2 === 1));
  it('has 16 rows', () => expect(combos).toHaveLength(16));
  for (const field of ['model', 'effort'] as const) {
    for (const present of combos) {
      it(`${field}: ${present.length === 0 ? 'nothing configured' : present.join('+')}`, () => {
        const pick = reviewerRoute(build(present, field), at);
        const winner = LEVELS.find((l) => present.includes(l));
        const expected = winner === undefined ? AGENT_DEFAULTS.reviewer[field] : (field === 'model' ? model : effort)[winner];
        expect(pick[field]).toBe(expected);
        expect(pick.why[field === 'model' ? 0 : 1]).toContain(winner === undefined ? 'default AGENT_DEFAULTS.reviewer' : winner === 'route' ? 'route models.reviewer.' + field : `${winner} models.reviewer.`);
      });
    }
  }

  it('a level that sets one field leaves the other to the next level', () => {
    const cfg = cfgOf({ reviewer: { model: 'opus', lane: { L: { model: 'haiku' } }, trigger: { security: { model: 'sonnet', effort: 'high' } } } });
    const pick = reviewerRoute(cfg, { route: 'reviewer', lane: 'L', triggers: ['security'] });
    expect(pick).toMatchObject({ model: 'sonnet', effort: 'high' });
  });

  it('with both triggers set, security is consulted before sensitive', () => {
    const cfg = cfgOf({ reviewer: { trigger: { security: { model: 'opus' }, sensitive: { model: 'haiku' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer', triggers: ['sensitive', 'security'] }).model).toBe('opus');
    expect(reviewerRoute(cfg, { route: 'reviewer', triggers: ['sensitive'] }).model).toBe('haiku');
    expect(reviewerRoute(cfg, { route: 'reviewer' }).model).toBe('sonnet');
  });

  it('a trigger that is not set on the dispatch is not consulted', () => {
    const cfg = cfgOf({ reviewer: { trigger: { security: { model: 'opus' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer', triggers: [] }).model).toBe('sonnet');
  });

  it('the final route reads its own lane and trigger keys, never the reviewer route\'s', () => {
    const cfg = cfgOf({ reviewer: { lane: { M: { model: 'haiku' } } }, 'reviewer.final': { lane: { M: { model: 'sonnet', effort: 'low' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer.final', lane: 'M' })).toMatchObject({ model: 'sonnet', effort: 'low' });
    expect(reviewerRoute(cfg, { route: 'reviewer', lane: 'M' })).toMatchObject({ model: 'haiku', effort: 'medium' });
  });

  it('a lens never counts for the final route', () => {
    const cfg = cfgOf({ reviewer: { lens: { security: { model: 'haiku' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer.final', lens: 'security' }).model).toBe('opus');
  });

  it('a lane key is looked up as an own key (no prototype names)', () => {
    expect(reviewerRoute(cfgOf({ reviewer: { lane: { M: { model: 'opus' } } } }), { route: 'reviewer', lane: 'constructor', lens: 'toString' }).model).toBe('sonnet');
  });

  it('another route resolves models.<route> over its default and ignores lens, lane and triggers', () => {
    const cfg = cfgOf({ executor: { model: 'opus' } });
    expect(reviewerRoute(cfg, { route: 'executor', lens: 'x', lane: 'L', triggers: ['security'] })).toMatchObject({ model: 'opus', effort: 'high' });
  });
});

describe('risk:calculation the adversarial lens default sits at the lens level', () => {
  it('is opus high', () => expect(LENS_DEFAULTS.adversarial).toEqual({ model: 'opus', effort: 'high' }));

  it('wins over a lane key, models.reviewer and the reviewer default', () => {
    const cfg = cfgOf({ reviewer: { model: 'haiku', effort: 'low', lane: { L: { model: 'sonnet', effort: 'medium' } } } });
    const pick = reviewerRoute(cfg, { route: 'reviewer', lens: 'adversarial', lane: 'L' });
    expect(pick).toMatchObject({ model: 'opus', effort: 'high' });
    expect(pick.why).toEqual(['model: built-in lens default LENS_DEFAULTS.adversarial.model = opus', 'effort: built-in lens default LENS_DEFAULTS.adversarial.effort = high']);
  });

  it('loses to a trigger key', () => {
    const cfg = cfgOf({ reviewer: { trigger: { security: { model: 'sonnet', effort: 'low' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer', lens: 'adversarial', triggers: ['security'] })).toMatchObject({ model: 'sonnet', effort: 'low' });
  });

  it("a team's lens key wins its fields; a field it leaves unset stays the built-in default", () => {
    const both = cfgOf({ reviewer: { lens: { adversarial: { model: 'sonnet', effort: 'medium' } } } });
    expect(reviewerRoute(both, { route: 'reviewer', lens: 'adversarial' })).toMatchObject({ model: 'sonnet', effort: 'medium' });
    // the resolver reads each field alone, so a leaf with only an effort (the schema asks for a model too) changes the effort and nothing else
    const effortOnly = cfgOf({ reviewer: { lens: { adversarial: { effort: 'medium' } } } });
    expect(reviewerRoute(effortOnly, { route: 'reviewer', lens: 'adversarial' })).toMatchObject({ model: 'opus', effort: 'medium' });
  });

  it('a lens with no default and no key falls through to the lane', () => {
    const cfg = cfgOf({ reviewer: { lane: { P: { model: 'opus' } } } });
    expect(reviewerRoute(cfg, { route: 'reviewer', lens: 'quality', lane: 'P' })).toMatchObject({ model: 'opus', effort: 'medium' });
  });
});

describe('risk:regression C-4: no models key keeps today\'s routes', () => {
  it('the reviewer is sonnet medium and the final reviewer opus medium', () => {
    expect(reviewerRoute(undefined, { route: 'reviewer' })).toMatchObject({ model: 'sonnet', effort: 'medium' });
    expect(reviewerRoute(undefined, { route: 'reviewer.final' })).toMatchObject({ model: 'opus', effort: 'medium' });
    expect(reviewerRoute({}, { route: 'reviewer', lane: 'M' })).toMatchObject({ model: 'sonnet', effort: 'medium' });
  });
});

describe('packageTriggers', () => {
  const BASE_CONFIG = 'accord: "0.34.0"\nsensitive:\n  auth: [src/auth/]\n';
  it('risk:fail-open a branch that drops a sensitive entry from its own config.yml still carries the trigger of the base config', () => {
    const branch = { sensitive: {} };
    expect(packageTriggers(branch, ['src/auth/login.ts'], false)).toEqual({ security: false, sensitive: false });
    expect(packageTriggers(branch, ['src/auth/login.ts'], false, BASE_CONFIG)).toEqual({ security: false, sensitive: true });
  });
  it('risk:regression the base entries add to the branch entries and a path under neither is not sensitive', () => {
    const branch = { sensitive: { pay: ['src/pay/'] } };
    expect(packageTriggers(branch, ['src/pay/a.ts'], false, BASE_CONFIG).sensitive).toBe(true);
    expect(packageTriggers(branch, ['src/other/a.ts'], false, BASE_CONFIG).sensitive).toBe(false);
    expect(packageTriggers(undefined, ['src/auth/a.ts'], false, 'not: [a mapping').sensitive).toBe(false);
  });
});

describe('reviewerDispatchLine', () => {
  it('risk:regression names a model the dispatch can take', () => {
    expect(reviewerDispatchLine('accord-reviewer', { model: 'opus', effort: 'high' })).toBe('dispatch accord-reviewer model=opus effort=high');
    expect(reviewerDispatchLine('accord-final-reviewer', { model: 'haiku', effort: 'low' })).toBe('dispatch accord-final-reviewer model=haiku effort=low');
  });
  it('risk:regression prints "as configured" for inherit and a claude id', () => {
    for (const model of ['inherit', 'claude-opus-4-5']) {
      expect(reviewerDispatchLine('accord-reviewer', { model, effort: 'medium' })).toBe('dispatch accord-reviewer as configured, since its model cannot be named in a dispatch');
    }
  });

  const LINE = (config: Pick<AccordConfig, 'models'>, at: ReviewerAt): string => reviewerDispatchLine('accord-reviewer', reviewerRoute(config, at));
  it('risk:regression a lens, lane or trigger model written as a claude id is dispatched by its family, with its effort, since the agent file holds only the route model', () => {
    const lens = cfgOf({ reviewer: { lens: { adversarial: { model: 'claude-opus-4-8', effort: 'xhigh' } } } });
    expect(LINE(lens, { route: 'reviewer', lens: 'adversarial', lane: 'M' })).toBe('dispatch accord-reviewer model=opus effort=xhigh');
    const lane = cfgOf({ reviewer: { lane: { L: { model: 'claude-opus-4-5' } } } });
    expect(LINE(lane, { route: 'reviewer', lane: 'L' })).toBe('dispatch accord-reviewer model=opus effort=medium');
    const trigger = cfgOf({ reviewer: { trigger: { security: { model: 'claude-sonnet-4-5', effort: 'max' } } } });
    expect(LINE(trigger, { route: 'reviewer', lane: 'M', triggers: ['security'] })).toBe('dispatch accord-reviewer model=sonnet effort=max');
  });
  it('risk:regression a nested model of inherit resolves to the route model when nothing lies between, and keeps its effort', () => {
    const config = cfgOf({ reviewer: { model: 'opus', lens: { smell: { model: 'inherit', effort: 'xhigh' } } } });
    const pick = reviewerRoute(config, { route: 'reviewer', lens: 'smell', lane: 'M' });
    expect(pick.model).toBe('opus');
    expect(pick.effort).toBe('xhigh');
    expect(LINE(config, { route: 'reviewer', lens: 'smell', lane: 'M' })).toBe('dispatch accord-reviewer model=opus effort=xhigh');
  });
  it('risk:regression a nested inherit leaves the model to the level below, so the documented example holds when the effort-only trigger is written as the schema accepts it', () => {
    const config = cfgOf({ reviewer: { lane: { L: { model: 'opus' } }, trigger: { sensitive: { model: 'inherit', effort: 'high' } } } });
    const pick = reviewerRoute(config, { route: 'reviewer', lane: 'L', triggers: ['sensitive'] });
    expect(pick.model).toBe('opus');
    expect(pick.effort).toBe('high');
    expect(pick.why).toEqual(['model: lane models.reviewer.lane.L.model = opus', 'effort: trigger models.reviewer.trigger.sensitive.effort = high']);
    expect(pick.skipped.model).toEqual(['trigger models.reviewer.trigger.sensitive.model = inherit: the level below decides']);
    // a lens that inherits falls to the built-in lens default, then the lane, then the route
    const lens = cfgOf({ reviewer: { model: 'sonnet', lens: { adversarial: { model: 'inherit', effort: 'low' } }, lane: { M: { model: 'haiku' } } } });
    const adversarial = reviewerRoute(lens, { route: 'reviewer', lens: 'adversarial', lane: 'M' });
    expect([adversarial.model, adversarial.effort]).toEqual(['opus', 'low']);
    const smell = reviewerRoute(cfgOf({ reviewer: { model: 'sonnet', lens: { smell: { model: 'inherit', effort: 'low' } }, lane: { M: { model: 'haiku' } } } }), { route: 'reviewer', lens: 'smell', lane: 'M' });
    expect([smell.model, smell.effort]).toEqual(['haiku', 'low']);
    // with nothing below, the route and then the default decide
    const bare = reviewerRoute(cfgOf({ reviewer: { lens: { smell: { model: 'inherit' } } } }), { route: 'reviewer', lens: 'smell', lane: 'M' });
    expect(bare.model).toBe(AGENT_DEFAULTS.reviewer.model);
    expect(bare.why[0]).toContain('default AGENT_DEFAULTS.reviewer');
  });
  it('risk:regression a route model the dispatch cannot name still prints its effort when a nested level sets one', () => {
    const config = cfgOf({ reviewer: { model: 'claude-opus-4-5', lane: { L: { model: 'inherit', effort: 'high' } } } });
    expect(LINE(config, { route: 'reviewer', lane: 'L' })).toBe('dispatch accord-reviewer effort=high as configured, since its model cannot be named in a dispatch');
    // a route-level pair alone is the agent file's own, so nothing is added
    expect(LINE(cfgOf({ reviewer: { model: 'claude-opus-4-5' } }), { route: 'reviewer', lane: 'L' })).toBe('dispatch accord-reviewer as configured, since its model cannot be named in a dispatch');
  });
});
