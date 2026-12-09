// The system map: the accepted tools and their layouts, the matcher of the committed map files and the git pathspecs that select the same paths, the rebuilt-file lint, and the stale-map check of
// `accord audit`, which speaks only once a map tool is set and then names how many commits changed the repository outside accord/ and the map since the map was last committed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MapLayout, RepoSnapshot } from '../src/index.js';
import { MAP_LAYOUTS, MAP_TOOLS, mapEnabled, mapExcludes, mapGenerated, mapLayout, mapLayoutOf, mapPathMatches, mapPathOf, mapPathspecs, mapStale } from '../src/index.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
/** One line of the note's `## Choice` section, split on `, `. */
const choice = (label: string): string[] => {
  const note = read('docs/benchmark/phase-14-map-tools.md');
  const section = note.slice(note.indexOf('## Choice'));
  const line = section.split('\n').find((l) => l.startsWith(label + ': '));
  expect(line, label).toBeDefined();
  return (line as string).slice(label.length + 2).split(', ');
};
const snap = (config: unknown, tree: string[] = []): RepoSnapshot => ({ config, tree }) as unknown as RepoSnapshot;

it('risk:regression control with no tool set the check returns nothing whatever the history says (SM-05)', () => {
  expect(mapStale({ enabled: false, folder: 'floorplan/', laterCommits: 40 })).toBeUndefined();
  expect(mapStale({ enabled: false, folder: 'floorplan/', lastMapCommit: 'abc1234', laterCommits: 3 })).toBeUndefined();
  expect(mapStale({ enabled: false, folder: 'floorplan/', laterCommits: 0 })).toBeUndefined();
});

it('risk:regression a tool with no commit of its map says no map is committed under the folder it is given, and names that folder in its fix (SM-05)', () => {
  const draft = mapStale({ enabled: true, folder: 'floorplan/', laterCommits: 0 });
  expect(draft?.text).toContain('no map is committed under floorplan/ yet');
  expect(draft?.fix).toContain('floorplan/');
  expect(draft?.fix).toContain("the tool's own update steps in your own session");
  expect(draft?.fix).toContain('nothing is blocked');
  expect(mapStale({ enabled: true, folder: 'elsewhere/', laterCommits: 0 })?.text).toContain('under elsewhere/ yet');
});

it('risk:regression control later commits outside accord/ are counted in the warning, and none means nothing to say (SM-05)', () => {
  const stale = mapStale({ enabled: true, folder: 'floorplan/', lastMapCommit: 'abc1234', laterCommits: 3 });
  expect(stale?.text).toContain('3 commits');
  expect(stale?.text).toContain('abc1234');
  expect(mapStale({ enabled: true, folder: 'floorplan/', lastMapCommit: 'abc1234', laterCommits: 1 })?.text).toContain('1 commit ');
  expect(mapStale({ enabled: true, folder: 'floorplan/', lastMapCommit: 'abc1234', laterCommits: 0 })).toBeUndefined();
});

it('risk:security with none no path is the map: accord/map/ is only the folder the loader leaves unread, and nothing is left out of a package or keeps a review (SM-06)', () => {
  const isMap = mapPathOf(MAP_LAYOUTS.none);
  for (const path of [MAP_LAYOUTS.none.folder + 'part-a.json', 'accord/map/x/y.json', 'accord/map', 'accord/map.md', 'floorplan/architecture.json', 'floorplan/descriptions/core.json']) expect(isMap(path), path).toBe(false);
});

describe('the accepted tools and their layouts', () => {
  it('risk:parsing MAP_TOOLS is none and floorplan, the keys of MAP_LAYOUTS and the schema enum (SM-03)', () => {
    const schema = JSON.parse(read('packages/core/schemas/config.schema.json')) as { properties: { map: { properties: { tool: { enum: string[] } } } } };
    expect([...MAP_TOOLS]).toEqual(['none', 'floorplan']);
    expect([...MAP_TOOLS]).toEqual(Object.keys(MAP_LAYOUTS));
    expect([...MAP_TOOLS]).toEqual(schema.properties.map.properties.tool.enum);
  });

  it("risk:regression the floorplan layout is the note's Committed and Generated lines, and the none layout commits nothing (SM-06)", () => {
    expect(MAP_LAYOUTS.floorplan.folder).toBe('floorplan/');
    expect([...MAP_LAYOUTS.floorplan.committed]).toEqual(choice('Committed'));
    expect([...MAP_LAYOUTS.floorplan.generated]).toEqual(choice('Generated'));
    expect(choice('Chosen tool')).toEqual(['floorplan']);
    expect(MAP_LAYOUTS.none).toEqual({ folder: 'accord/map/', committed: [], generated: [] });
    for (const layout of Object.values(MAP_LAYOUTS) as MapLayout[]) {
      for (const pattern of [...layout.committed, ...layout.generated]) {
        expect(pattern.startsWith(layout.folder), pattern).toBe(true);
        expect(pattern.includes('\\'), pattern).toBe(false);
      }
    }
  });

  it('risk:security an invalid value reads as the none layout, so it never names a path outside accord/ (SM-03)', () => {
    for (const tool of [undefined, '', 'none', 'Floorplan', 'archify', '__proto__', 'constructor', 'toString', 'hasOwnProperty']) expect(mapLayout(tool), String(tool)).toBe(MAP_LAYOUTS.none);
    expect(mapLayout('floorplan')).toBe(MAP_LAYOUTS.floorplan);
    expect(mapLayoutOf(snap({ map: { tool: 'floorplan' } }))).toBe(MAP_LAYOUTS.floorplan);
    for (const config of [{ map: { tool: 'none' } }, {}, undefined, { map: { tool: 'Floorplan' } }, { map: {} }]) expect(mapLayoutOf(snap(config)), JSON.stringify(config)).toBe(MAP_LAYOUTS.none);
  });

  it('risk:parsing a tool is set only for an accepted value other than none (SM-03)', () => {
    expect(mapEnabled('floorplan')).toBe(true);
    for (const tool of [undefined, '', 'none', 'anything', 'Floorplan', 'archify', '__proto__', 'constructor']) expect(mapEnabled(tool), String(tool)).toBe(false);
  });
});

describe('the matcher of map paths', () => {
  it('risk:parsing an exact path, a folder and a last-segment star match as the three shapes say (SM-06)', () => {
    expect(mapPathMatches('floorplan/graph.json', 'floorplan/graph.json')).toBe(true);
    for (const path of ['floorplan/graph.json/x', 'floorplan/graph.jsonx', 'xfloorplan/graph.json', 'floorplan/graph.jso']) expect(mapPathMatches(path, 'floorplan/graph.json'), path).toBe(false);
    expect(mapPathMatches('floorplan/.cache/a/b.json', 'floorplan/.cache/')).toBe(true);
    expect(mapPathMatches('floorplan/.cache', 'floorplan/.cache/')).toBe(false);
    expect(mapPathMatches('floorplan/serve.mjs', 'floorplan/*.mjs')).toBe(true);
    for (const path of ['floorplan/x/serve.mjs', 'floorplan/serve.mjs.bak', 'src/floorplan/serve.mjs']) expect(mapPathMatches(path, 'floorplan/*.mjs'), path).toBe(false);
    expect(mapPathMatches('floorplan/descriptions/core.json', 'floorplan/descriptions/*.json')).toBe(true);
    expect(mapPathMatches('floorplan/descriptions/sub/x.json', 'floorplan/descriptions/*.json')).toBe(false);
  });

  it('risk:security the floorplan map is its committed files only: code and a directory replacing a map file are not the map (SM-06, SM-07)', () => {
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    for (const path of ['floorplan/architecture.json', 'floorplan/descriptions/core.json', 'floorplan/custom-flows.json']) expect(isMap(path), path).toBe(true);
    for (const path of [
      'floorplan/evil.mjs',
      'floorplan/descriptions/sub/x.json',
      'floorplan/architecture.json/evil.mjs',
      'floorplan/custom-flows.json/x.mjs',
      'floorplan/architecture.jso[n]/evil.mjs',
      'floorplan/graph.json',
      'floorplan/.gitignore',
      'floorplan.md',
      'floorplanx/a',
      'src/floorplan/architecture.json',
      'accord/map/a.json',
    ])
      expect(isMap(path), path).toBe(false);
    const none = mapPathOf(MAP_LAYOUTS.none);
    for (const path of ['accord/map/a.json', 'accord/map/x/y.json', 'accord/map', 'accord/map.md', 'floorplan/architecture.json']) expect(none(path), path).toBe(false);
  });

  it('risk:security a description named like a manifest or a dot file is not the map, whatever its case, so a reviewer reads it (SM-06, SM-07)', () => {
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    for (const name of [
      'package.json',
      'Package.JSON',
      'package-lock.json',
      'composer.json',
      'deno.json',
      'tsconfig.json',
      'tsconfig.base.json',
      'jsconfig.json',
      'appsettings.json',
      'appsettings.Development.json',
      'launchSettings.json',
      'global.json',
      '.eslintrc.json',
      '.babelrc.json',
      '.json',
    ])
      expect(isMap('floorplan/descriptions/' + name), name).toBe(false);
    for (const name of ['core.json', 'my-package.json', 'cli.json', 'globals.json']) expect(isMap('floorplan/descriptions/' + name), name).toBe(true);
    expect(isMap('floorplan/architecture.json')).toBe(true);
    expect(isMap('floorplan/custom-flows.json')).toBe(true);
  });

  it('risk:security a description named like a file a build tool, an editor or a host discovers by name is not the map, whatever its case (SM-06, SM-07)', () => {
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    for (const name of [
      'project.json',
      'Project.json',
      'workspace.json',
      'angular.json',
      'nx.json',
      'turbo.json',
      'lerna.json',
      'biome.json',
      'renovate.json',
      'vercel.json',
      'firebase.json',
      'app.json',
      'manifest.json',
      'jest.config.json',
      'vite.config.json',
      'app.settings.json',
      'nuget.json',
      'package.web.json',
      'packages.json',
      'tsconfigx.json',
      'deno.jsonc',
      'biome.jsonc',
      'my.code-workspace',
      'tsconfig.app.json',
      'jsconfig.base.json',
      'src.json',
      'babelrc.json',
      'deno.json',
      'composer.json',
      'global.json',
      'launchSettings.json',
      'appsettings.Production.json',
    ])
      expect(isMap('floorplan/descriptions/' + name), name).toBe(false);
    for (const name of ['projects.json', 'my-project.json', 'web.app-shell.json', 'config.json', 'settings.json', 'nx-cloud-docs.json']) expect(isMap('floorplan/descriptions/' + name), name).toBe(true);
  });

  it('risk:security a description is the map only under a name floorplan writes: a part id of letters, digits, _, - and ., with an optional --N part suffix (SM-06, SM-07)', () => {
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    for (const name of ['web.json', 'web.pages.json', 'api.routes--2.json', 'shop_api.json', 'v2.json', '\u0111\u01a1n-h\u00e0ng.json'])
      expect(isMap('floorplan/descriptions/' + name), name).toBe(true);
    for (const name of ['a b.json', 'x@y.json', 'a+b.json', '(x).json', 'a~1.json', "it's.json", 'a$b.json', 'a,b.json'])
      expect(isMap('floorplan/descriptions/' + name), name).toBe(false);
  });

  it('risk:security the pathspecs write an exact path with its last character as a class, keep a star, and write every other special character as its class (SM-06)', () => {
    expect(mapPathspecs(MAP_LAYOUTS.floorplan)).toEqual([':(glob)floorplan/architecture.jso[n]', ':(glob)floorplan/descriptions/*.json', ':(glob)floorplan/custom-flows.jso[n]']);
    expect(mapExcludes(MAP_LAYOUTS.floorplan)).toEqual([':(exclude,glob)floorplan/architecture.jso[n]', ':(exclude,glob)floorplan/descriptions/*.json', ':(exclude,glob)floorplan/custom-flows.jso[n]']);
    expect(mapPathspecs(MAP_LAYOUTS.none)).toEqual([]);
    expect(mapExcludes(MAP_LAYOUTS.none)).toEqual([]);
    const test: MapLayout = { folder: 'x/', committed: ['x/a?b.json', 'x/c]', 'x/*.j?'], generated: [] };
    expect(mapPathspecs(test)).toEqual([':(glob)x/a[?]b.jso[n]', ':(glob)x/c[]]', ':(glob)x/*.j[?]']);
  });

  it('risk:security no committed sample path is a rebuilt file (SM-06)', () => {
    const { committed, generated } = MAP_LAYOUTS.floorplan;
    const samples = committed.map((p) => p.replace('*', 'core'));
    for (const path of samples) for (const pattern of generated) expect(mapPathMatches(path, pattern), `${path} ${pattern}`).toBe(false);
  });
});

describe('the rebuilt-file lint draft', () => {
  it('risk:security with floorplan each tracked rebuilt file is one draft naming it and the git rm --cached fix, and a committed file is none (SM-06)', () => {
    const rebuilt = ['floorplan/.cache/scan.json', 'floorplan/graph.json', 'floorplan/index.html', 'floorplan/recent-work.json', 'floorplan/serve.mjs'];
    const kept = ['floorplan/.gitignore', 'floorplan/architecture.json', 'floorplan/custom-flows.json', 'floorplan/descriptions/core.json', 'src/floorplan/graph.json'];
    const drafts = mapGenerated(snap({ map: { tool: 'floorplan' } }, [...rebuilt, ...kept].sort()));
    expect(drafts.map((d) => d.file)).toEqual(rebuilt);
    for (const d of drafts) expect(d.reason).toContain(`git rm --cached ${d.file}`);
  });

  it('risk:regression with none, no key or an invalid value the lint draft is empty (SM-06)', () => {
    for (const config of [{ map: { tool: 'none' } }, {}, undefined, { map: { tool: 'Floorplan' } }]) expect(mapGenerated(snap(config, ['floorplan/graph.json', 'floorplan/serve.mjs']))).toEqual([]);
  });
});
