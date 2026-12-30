// A command in accord/config.yml that holds only spaces runs nothing. `accord lint` warns about it and refuses nothing, since a schema error would make accord
// read the whole config as missing.
import { expect, it } from 'vitest';
import { lintSnapshot, loadConfig, loadSnapshot, OVERRIDABLE } from '../src/index.js';
import { RUNNING } from '../../../test/helpers/lane.js';

const HEAD = [`accord: "${RUNNING}"`, 'profile: build', 'design:', '  tokens: ""', 'roles: [ba, dev]', 'runtimes: [claude]'];
const REMOTE = '    remote: "https://github.com/o/web.git"';

/** The eleven command keys that refuse the empty string: pointer, dotted name and the config lines that set it to `value` (a JSON string is a YAML one). */
const KEYS: [pointer: string, name: string, lines: (value: string) => string[]][] = [
  ['/tracker/command', 'tracker.command', (v) => ['tracker:', '  adapter: script', `  command: ${v}`]],
  ['/tests/architecture', 'tests.architecture', (v) => ['tests:', '  report: reports/junit.xml', `  architecture: ${v}`]],
  ['/build/regenerate', 'build.regenerate', (v) => ['build:', `  regenerate: ${v}`]],
  ['/ui/screenshots', 'ui.screenshots', (v) => ['ui:', `  screenshots: ${v}`]],
  ['/commits/message/command', 'commits.message.command', (v) => ['commits:', '  message:', '    preset: conventional', `    command: ${v}`]],
  ['/repos/web/tests', 'repos.web.tests', (v) => ['repos:', '  web:', REMOTE, `    tests: ${v}`]],
  ['/repos/web/affected', 'repos.web.affected', (v) => ['repos:', '  web:', REMOTE, `    affected: ${v}`]],
  ['/repos/web/architecture', 'repos.web.architecture', (v) => ['repos:', '  web:', REMOTE, `    architecture: ${v}`]],
  ['/git/sync', 'git.sync', (v) => ['git:', `  sync: ${v}`]],
  ['/pr/command', 'pr.command', (v) => ['pr:', `  command: ${v}`]],
  ['/audit/command', 'audit.command', (v) => ['audit:', `  command: ${v}`]],
];

const config = (lines: string[]): string => [...HEAD, ...(lines.includes('tracker:') ? [] : ['tracker:', '  adapter: none']), ...lines, ''].join('\n');
const lint = (text: string) => lintSnapshot(loadSnapshot({ files: { 'accord/config.yml': text }, tree: ['accord/config.yml'] }));
const blank = (text: string) => lint(text).findings.filter((f) => f.rule === 'lint.command-blank');

it('risk:regression each of the eleven command keys that holds only spaces gives one warning at its own pointer, and no error', () => {
  expect(new Set(KEYS.map(([pointer]) => pointer)).size).toBe(11);
  for (const [pointer, name, lines] of KEYS) {
    for (const value of [' ', '   ']) {
      const out = lint(config(lines(JSON.stringify(value))));
      expect(out.errors, name).toBe(0);
      expect(out.findings.filter((f) => f.rule === 'lint.command-blank').map((f) => [f.level, f.file, f.pointer]), name).toEqual([['warning', 'accord/config.yml', pointer]]);
      const reason = out.findings.find((f) => f.rule === 'lint.command-blank')!.reason;
      expect(reason, name).toContain(`${name} holds only spaces, so there is no command to run`);
      // the adapter `script` needs a command, so `accord config unset tracker.command` is refused there
      if (name === 'tracker.command') expect(reason).not.toContain('config unset');
      else expect(reason, name).toContain(`accord config unset ${name}`);
    }
  }
});

it('risk:regression a config with a blank command loads without a finding and its other settings are still read', () => {
  for (const [, name, lines] of KEYS) {
    const out = loadConfig('accord/config.yml', config([...lines('"  "'), 'review:', '  mode: outcome']));
    expect(out.findings, name).toEqual([]);
    expect(out.config?.review?.mode, name).toBe('outcome');
  }
});

it('risk:regression no warning for a command, a command with a leading space, a missing key or a missing config; a blank MCP command keeps its one error', () => {
  for (const [, name, lines] of KEYS) {
    for (const value of ['npm run x', '  npm run x']) expect(blank(config(lines(JSON.stringify(value)))), name).toEqual([]);
  }
  expect(blank(config([]))).toEqual([]);
  expect(lintSnapshot(loadSnapshot({ files: {}, tree: [] })).findings.filter((f) => f.rule === 'lint.command-blank')).toEqual([]);
  const mcp = lint(config(['agents:', '  executor:', '    mcp:', '      - db: { type: stdio, command: "  " }']));
  expect(mcp.findings.map((f) => f.rule)).toEqual(['lint.agents-config']);
  expect(mcp.errors).toBe(1);
});

it('risk:regression a team may turn the rule off or raise it to an error with strictness.levels', () => {
  const at = (level: string) => config(['git:', '  sync: " "', 'strictness:', '  levels:', `    lint.command-blank: ${level}`]);
  expect(blank(at('off'))).toEqual([]);
  expect(blank(at('error')).map((f) => f.level)).toEqual(['error']);
  expect(lint(at('error')).errors).toBe(1);
  expect(OVERRIDABLE).toContain('lint.command-blank');
});
