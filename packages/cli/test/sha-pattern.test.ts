// A full commit id has one pattern per meaning: 40 to 64 lower-case hex digits is core's FULL_SHA, and a place with another rule says so in its name.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const HOME = 'packages/core/src/model/sha.ts';

/** Every hand-written source file of core and the CLI, by posix path from the root, with its lines. */
function sources(): [string, string[]][] {
  const files = ['packages/cli/src', 'packages/core/src']
    .flatMap((folder) => readdirSync(join(repoRoot, folder), { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile() && d.name.endsWith('.ts'))
    .map((d) => relative(repoRoot, join(d.parentPath, d.name)).split(sep).join('/'))
    .filter((rel) => !rel.includes('/generated/'));
  // a scan that reads nothing would pass for free
  expect(files.length).toBeGreaterThan(100);
  return files.map((rel): [string, string[]] => [rel, readFileSync(join(repoRoot, rel), 'utf8').split('\n')]);
}

/** `<file>:<line>` of every line `pattern` matches. */
const places = (pattern: RegExp): string[] => sources().flatMap(([rel, lines]) => lines.flatMap((line, i) => (pattern.test(line) ? [`${rel}:${i + 1}`] : [])));

/** The anchored pattern written out, with or without a group around the digits; with the `i` flag it is another rule, which also takes upper case. */
const WRITTEN_OUT = /\^\(?(?:\?:)?\[0-9a-f\]\{40,64\}\)?\$(?!\/[a-z]*i)/;

it('risk:regression no source file but model/sha.ts writes out the anchored lower-case 40-to-64 pattern', () => {
  expect(places(WRITTEN_OUT).filter((place) => !place.startsWith(HOME + ':'))).toEqual([]);
});

it('risk:regression the only constant named FULL_SHA is the one in model/sha.ts, so the name has one meaning', () => {
  expect(places(/\bconst FULL_SHA\b/).map((place) => place.replace(/:\d+$/, ''))).toEqual([HOME]);
});
