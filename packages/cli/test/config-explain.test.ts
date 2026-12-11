// Phase 17 D-05, D-06 (17-03): `accord config explain` and the config check warning for a lens key that names no lens, on real sandbox repositories.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) rmSync(repos.pop() as string, { recursive: true, force: true });
});

function sandbox(models = '', extra: Record<string, string> = {}): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG + (models === '' ? '' : 'models:\n' + models), ...extra });
  return repo;
}
const explain = (repo: string, ...argv: string[]): ReturnType<typeof run> => run(['config', 'explain', ...argv], repo);

describe('risk:calculation accord config explain prints the pick, the level and the dispatch line', () => {
  it('a lane key: header, one line per field naming its level, the passed-over levels, the dispatch line', async () => {
    const repo = sandbox('  reviewer:\n    lane:\n      L: { model: opus }\n');
    const r = await explain(repo, 'reviewer', '--lane', 'L');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(r.out.split('\n')).toEqual([
      'reviewer lane L: model=opus effort=medium',
      'model: lane models.reviewer.lane.L.model = opus',
      'effort: default AGENT_DEFAULTS.reviewer = medium',
      '  passed over: lane models.reviewer.lane.L.effort: not set; route models.reviewer.effort: not set',
      'dispatch accord-reviewer model=opus effort=medium',
      '',
    ]);
  });

  it('the adversarial lens with no models key: the built-in lens default for both fields', async () => {
    const r = await explain(sandbox(), 'reviewer', '--lens', 'adversarial');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('reviewer lens adversarial: model=opus effort=high');
    expect(r.out).toContain('model: built-in lens default LENS_DEFAULTS.adversarial.model = opus');
    expect(r.out).toContain('effort: built-in lens default LENS_DEFAULTS.adversarial.effort = high');
    expect(r.out).toContain('passed over: lens models.reviewer.lens.adversarial.model: not set');
    expect(r.out.trimEnd().split('\n').pop()).toBe('dispatch accord-reviewer model=opus effort=high');
  });

  it('the final route with a trigger key', async () => {
    const repo = sandbox('  reviewer.final:\n    trigger:\n      sensitive: { model: opus, effort: high }\n');
    const r = await explain(repo, 'reviewer.final', '--trigger', 'sensitive');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('reviewer.final trigger sensitive: model=opus effort=high');
    expect(r.out).toContain('model: trigger models.reviewer.final.trigger.sensitive.model = opus');
    expect(r.out.trimEnd().split('\n').pop()).toBe('dispatch accord-final-reviewer model=opus effort=high');
  });

  it('both triggers: security is consulted before sensitive', async () => {
    const repo = sandbox('  reviewer:\n    trigger:\n      security: { model: opus, effort: max }\n      sensitive: { model: haiku, effort: low }\n');
    const r = await explain(repo, 'reviewer', '--trigger', 'sensitive', '--trigger', 'security');
    expect(r.out.split('\n')[0]).toBe('reviewer trigger sensitive,security: model=opus effort=max');
    expect(r.out).toContain('model: trigger models.reviewer.trigger.security.model = opus');
  });

  it('a nested model of inherit is shown as inherit and the level below decides', async () => {
    const r = await explain(sandbox('  reviewer:\n    model: sonnet\n    lens:\n      adversarial: { model: inherit, effort: low }\n'), 'reviewer', '--lens', 'adversarial');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('reviewer lens adversarial: model=opus effort=low');
    expect(r.out).toContain('model: built-in lens default LENS_DEFAULTS.adversarial.model = opus');
    expect(r.out).toContain('passed over: lens models.reviewer.lens.adversarial.model = inherit: the level below decides');
    const lane = await explain(sandbox('  reviewer:\n    lane:\n      L: { model: opus }\n    trigger:\n      sensitive: { model: inherit, effort: high }\n'), 'reviewer', '--lane', 'L', '--trigger', 'sensitive');
    expect(lane.out.split('\n')[0]).toBe('reviewer lane L trigger sensitive: model=opus effort=high');
  });

  it('a model a dispatch cannot name prints the as-configured sentence', async () => {
    const r = await explain(sandbox('  reviewer: { model: claude-opus-4-5 }\n'), 'reviewer');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('reviewer: model=claude-opus-4-5 effort=medium');
    expect(r.out.trimEnd().split('\n').pop()).toBe('dispatch accord-reviewer as configured, since its model cannot be named in a dispatch');
  });

  it('no models key: sonnet medium and opus medium, as AGENT_DEFAULTS says', async () => {
    const repo = sandbox();
    expect((await explain(repo, 'reviewer')).out).toContain('dispatch accord-reviewer model=sonnet effort=medium');
    expect((await explain(repo, 'reviewer.final')).out).toContain('dispatch accord-final-reviewer model=opus effort=medium');
  });

  it('another route resolves models.<route> over its default the same way', async () => {
    const r = await explain(sandbox('  executor: { model: opus }\n'), 'executor');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toBe('executor: model=opus effort=high');
    expect(r.out).toContain('model: route models.executor.model = opus');
    expect(r.out).toContain('effort: default AGENT_DEFAULTS.executor = high');
    expect(r.out.trimEnd().split('\n').pop()).toBe('dispatch accord-executor model=opus effort=high');
  });

  it('--lens ui names the UI reviewer when ui.review is set', async () => {
    const repo = sandbox('', {});
    writeFileSync(join(repo, 'accord', 'config.yml'), CONFIG + 'ui:\n  review: impeccable:impeccable\n');
    const r = await explain(repo, 'reviewer', '--lens', 'ui');
    expect(r.code).toBe(0);
    expect(r.out.trimEnd().split('\n').pop()).toBe('dispatch accord-reviewer-ui model=sonnet effort=medium');
    const plain = await explain(sandbox(), 'reviewer', '--lens', 'ui');
    expect(plain.out.trimEnd().split('\n').pop()).toBe('dispatch accord-reviewer model=sonnet effort=medium');
  });
});

describe('risk:parsing accord config explain refuses what it cannot answer, exit 2, one message', () => {
  it.each([
    ['--lens on a route that is not the reviewer', ['executor', '--lens', 'x'], '--lens is for the reviewer route only'],
    ['--lens on the final route', ['reviewer.final', '--lens', 'security'], '--lens is for the reviewer route only'],
    ['lane S', ['reviewer', '--lane', 'S'], 'not a lane with a reviewer'],
    ['--lane on another route', ['critic', '--lane', 'M'], '--lane is for the reviewer routes only'],
    ['--trigger on another route', ['planner', '--trigger', 'security'], '--trigger is for the reviewer routes only'],
    ['an unknown trigger', ['reviewer', '--trigger', 'other'], 'not a trigger'],
    ['an unknown route', ['nobody'], 'no route nobody'],
    ['a prototype name as a route', ['constructor'], 'no route constructor'],
    ['a lens name with an upper-case letter', ['reviewer', '--lens', 'Security'], 'not a lens name'],
  ])('%s', async (_name, argv, message) => {
    const r = await explain(sandbox(), ...argv);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain(message);
    expect(r.err.trimEnd().split('\n')).toHaveLength(1);
  });
});

describe('risk:regression accord config check warns for a lens key that names no lens', () => {
  const MIS = '  reviewer:\n    lens:\n      secuirty: { model: opus }\n';

  it('names the key, keeps the exit code, and prints it in --json as a warning', async () => {
    const repo = sandbox(MIS);
    const r = await run(['config', 'check'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toBe(
      'accord/config.yml: valid\nwarning: models.reviewer.lens.secuirty names no lens: no built-in lens and no accord/lenses/secuirty.md at the default branch; it is never used\n',
    );
    const json = JSON.parse((await run(['config', 'check', '--json'], repo)).out) as { findings: unknown[]; warnings: string[] };
    expect(json.findings).toEqual([]);
    expect(json.warnings).toHaveLength(1);
    expect(json.warnings[0]).toContain('models.reviewer.lens.secuirty');
  });

  it('no warning for a built-in lens, the adversarial lens, or a lens with a file at the default branch', async () => {
    const repo = sandbox('  reviewer:\n    lens:\n      security: { model: opus }\n      adversarial: { model: opus }\n      house-style: { model: opus }\n', {
      'accord/lenses/house-style.md': '---\nname: house-style\n---\nCheck the house style.\n',
    });
    const r = await run(['config', 'check'], repo);
    expect(r.code).toBe(0);
    expect(r.out).toBe('accord/config.yml: valid\n');
    expect(JSON.parse((await run(['config', 'check', '--json'], repo)).out)).toEqual({ findings: [] });
  });

  it('no models key, no warning, and the --json shape is today\'s', async () => {
    const repo = sandbox();
    expect((await run(['config', 'check'], repo)).out).toBe('accord/config.yml: valid\n');
  });

  it('a config with a finding gets its findings and no lens warning', async () => {
    const repo = sandbox(MIS + '    trigger:\n      other: { model: opus }\n');
    const r = await run(['config', 'check'], repo);
    expect(r.code).toBe(1);
    expect(r.out).not.toContain('warning:');
  });
});
