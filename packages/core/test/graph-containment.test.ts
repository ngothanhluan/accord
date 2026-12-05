import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Phase 9 plan 08 (CG-05, Ruling R14): the code-graph tool is measured by script only. Nothing the product ships (packages/, outside its test folders) names it, starts it or configures it, and no package.json lists it. The names are test
// data here, which is why this file's own folder (`test`) is left out of the scan, as every fixture and test of the tool's adapter is.
const NAMES = ['colbymchenry', 'codegraph']; // the package scope, the package and command name, and (by prefix) the environment variables `CODEGRAPH_*`
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies', 'overrides'];
const root = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = (): string[] => execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter((p) => p !== '');

const outsideTests = (path: string): boolean => !path.split('/').some((segment) => segment === 'test' || segment === 'tests');
const mentions = (text: string): boolean => NAMES.some((name) => text.toLowerCase().includes(name));
const hits = (files: ReadonlyMap<string, string>): string[] => [...files].filter(([path, text]) => outsideTests(path) && mentions(text)).map(([path]) => path).sort();
const listed = (manifest: string): string[] => {
  const json = JSON.parse(manifest) as Record<string, unknown>;
  return DEPENDENCY_FIELDS.flatMap((field) => {
    const value = json[field];
    if (Array.isArray(value)) return value.map(String).filter(mentions);
    return value !== null && typeof value === 'object' ? Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [k, typeof v === 'string' ? v : ''].filter(mentions)) : [];
  });
};

it('risk:security no file under packages/ outside its test folders names the graph tool, and no package.json lists it (9-ac-10, CG-05)', () => {
  const all = tracked();
  const paths = all.filter((p) => p.startsWith('packages/') && outsideTests(p));
  expect(paths.length).toBeGreaterThan(100); // the scan reads the real tree, not an empty list
  const files = new Map(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]));
  expect(hits(files)).toEqual([]);
  const manifests = all.filter((p) => p === 'package.json' || p.endsWith('/package.json'));
  expect(manifests.length).toBeGreaterThan(1);
  for (const path of manifests) expect(listed(readFileSync(join(root, path), 'utf8')), path).toEqual([]);
  // a lock file that holds the tool is a dependency entry too
  expect(mentions(readFileSync(join(root, 'package-lock.json'), 'utf8'))).toBe(false);
});

it('risk:security the scan itself sees a mention in a source file, a skill, a schema and a dependency entry, and leaves a test folder alone (9-ac-10, CG-05)', () => {
  const files = new Map([
    ['packages/cli/src/commands/x.ts', "spawn('codegraph', ['init'])"],
    ['packages/core/skills/shared/x.md', 'run the @colbymchenry/codegraph tool'],
    ['packages/core/schemas/config.json', '{ "properties": { "graph": { "description": "CODEGRAPH_TELEMETRY" } } }'],
    ['packages/core/test/fixtures/x.mjs', 'codegraph is named here on purpose'],
    ['packages/cli/tests/y.test.ts', 'codegraph'],
    ['packages/core/src/ok.ts', 'export const ok = 1;'],
  ]);
  expect(hits(files)).toEqual(['packages/cli/src/commands/x.ts', 'packages/core/schemas/config.json', 'packages/core/skills/shared/x.md']);
  expect(listed(JSON.stringify({ name: 'x', devDependencies: { '@colbymchenry/codegraph': '^1.6.7' } }))).toEqual(['@colbymchenry/codegraph']);
  expect(listed(JSON.stringify({ name: 'x', optionalDependencies: { tool: 'npm:@colbymchenry/codegraph@1' } }))).toEqual(['npm:@colbymchenry/codegraph@1']);
  expect(listed(JSON.stringify({ name: 'x', dependencies: { commander: '^15.0.0' }, scripts: { graph: 'codegraph init' } }))).toEqual([]);
});
