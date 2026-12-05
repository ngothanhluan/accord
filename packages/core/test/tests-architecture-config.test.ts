// Phase 10.1.1 D-19 (amended, widened): `tests.architecture` and `repos.<name>.architecture` are the one-line commands that check layer rules, declared in this repository's config. The schema takes one
// line of text with no control character and refuses an empty value; the keys list and the area texts name them; and `accord audit` never calls `repos.<name>.architecture` unset for a config that sets it.
import { expect, it } from 'vitest';
import { CONFIG_AREAS, CONFIG_KEYS, loadConfig, newKeys, resolveKeyPath, setKeysOf } from '../src/index.js';

const BASE = ['accord: "1.0.0"', 'profile: build', 'tracker:', '  adapter: none', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]', ''].join('\n');
const TOOLS = 'https://github.com/acme/tools.git';

/** The findings of BASE plus one top-level key written as JSON flow, so no YAML quoting rule changes what the test means. */
const findings = (key: string, value: unknown): string[] => loadConfig('accord/config.yml', BASE + key + ': ' + JSON.stringify(value) + '\n').findings.map((f) => `${f.pointer ?? ''} ${f.reason}`);
const tests = (architecture: unknown): string[] => findings('tests', { report: 'reports/junit.xml', architecture });
const repos = (architecture: unknown): string[] => findings('repos', { tools: { remote: TOOLS, architecture } });
const areaText = (key: string): string => CONFIG_AREAS.flatMap((a) => a.keys).find((k) => k.key === key)?.text ?? '';

it('risk:parsing tests.architecture takes one line of text and refuses an empty value or a line break (D-19)', () => {
  expect(tests('npm run test:arch')).toEqual([]);
  for (const bad of ['', 'npm run a\nrm -rf x', 'npm run a\rb']) {
    const found = tests(bad);
    expect(found.some((f) => f.startsWith('/tests/architecture')), JSON.stringify(bad)).toBe(true);
  }
});

it('risk:parsing repos.<name>.architecture takes one line of text and refuses an empty value or a line break (D-19 widened)', () => {
  expect(repos('npm run test:arch')).toEqual([]);
  for (const bad of ['', 'npm run a\nrm -rf x', 'npm run a\rb']) {
    const found = repos(bad);
    expect(found.some((f) => f.startsWith('/repos/tools/architecture')), JSON.stringify(bad)).toBe(true);
  }
});

it('risk:regression config-keys.json holds tests.architecture and repos.<name>.architecture rows since 0.29.0, and the tests and repos area texts name them (D-19, D-19 widened)', () => {
  for (const key of ['tests.architecture', 'repos.<name>.architecture']) {
    const rows = CONFIG_KEYS.filter((r) => r.key === key);
    expect(rows, key).toHaveLength(1);
    expect(rows[0].since, key).toBe('0.29.0');
    expect(rows[0].default.trim(), key).not.toBe('');
  }
  expect(resolveKeyPath('tests.architecture')).toEqual(['tests', 'architecture']);
  expect(resolveKeyPath('repos.<name>.architecture')).toBeDefined();
  expect(areaText('tests')).toContain('tests.architecture');
  expect(areaText('tests')).toMatch(/layer rules/);
  expect(areaText('repos')).toContain('repos.<name>.architecture');
});

it('risk:regression the audit new-key list drops repos.<name>.architecture when any repository sets architecture and keeps it when none does (D-19 widened)', () => {
  const rows = CONFIG_KEYS.filter((r) => r.key === 'repos.<name>.architecture');
  const set = loadConfig('accord/config.yml', BASE + 'repos: ' + JSON.stringify({ tools: { remote: TOOLS, architecture: 'npm run test:arch' } }) + '\n');
  const unset = loadConfig('accord/config.yml', BASE + 'repos: ' + JSON.stringify({ tools: { remote: TOOLS } }) + '\n');
  expect(newKeys(rows, '0.28.1', '0.29.0', setKeysOf(set.config))).toEqual([]);
  expect(newKeys(rows, '0.28.1', '0.29.0', setKeysOf(unset.config)).map((r) => r.key)).toEqual(['repos.<name>.architecture']);
  // an exact row is not loosened: tests.architecture set under a repository is not tests.architecture of this one
  const exact = CONFIG_KEYS.filter((r) => r.key === 'tests.architecture');
  expect(newKeys(exact, '0.28.1', '0.29.0', setKeysOf(set.config)).map((r) => r.key)).toEqual(['tests.architecture']);
});
