// Phase 9 D-05: the wiring candidate list. From the tracked files and their text alone (no model, no index) it names the files likely wired to the files a scout reply lists: tests that import a seed, files that import a seed,
// and files that use a name a seed exports. Pure: no node import, no filesystem; the host hands it the tracked list and a read callback.
// T-09-05: no regular expression is built from reply text or file text. The patterns below are fixed, and an exported name is found with `indexOf` plus an identifier-boundary test.
import { matches } from '../gate/scope.js';
import { configLists } from '../load/config.js';
import { otherPath } from './report.js';

/** The owner's budget for `## Wiring` (CONTEXT Ruling "`## Wiring` has its own budget", 2026-12-04): one line per candidate, at most this many; a constant, read from no saved reply. */
export const CANDIDATE_CAP = 12;

/** R6: the extensions of the files whose text is read, as importers and as name users. */
export const CODE_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.cs'];

/** Why a file is a candidate: a test that imports a seed, a file that imports a seed, or a file that uses a name a seed exports. */
export interface Candidate {
  path: string;
  why: 'test' | 'importer' | 'name';
  seed: string;
  name?: string;
}

export interface CandidateInput {
  seeds: readonly string[]; // the `## Files` entries; a `<name>:<path>` row is no seed and only counts in `otherSeeds`
  tracked: readonly string[];
  read: (paths: readonly string[]) => (string | undefined)[];
  config?: string; // the working tree's accord/config.yml text: its `generated:` paths are never candidates
  rendered?: readonly string[]; // the paths accord skills sync writes: never candidates
  cap?: number; // defaults to CANDIDATE_CAP; a rescore passes Infinity for its uncapped count
}

export interface CandidateList {
  listed: Candidate[];
  left: number; // candidates beyond the cap
  otherSeeds: number; // `## Files` rows of another repository, which seed nothing
}

const SLICE = 100;
const MAX_BYTES = 256 * 1024; // R6: a larger file is neither read for candidates nor a candidate
const NAMES_PER_SEED = 20;
const NAMES_IN_ALL = 60;
const MIN_NAME = 4;
const STOPLIST = new Set(['index', 'default', 'main', 'run', 'test', 'init', 'data', 'name', 'type', 'value']);
const TEST_FOLDER = new Set(['test', 'tests', '__tests__']);
const DOTNET_TEST_FOLDER = /\.(?:Tests|UnitTests|IntegrationTests)$/;
const MAX_IMPORTS = 400; // imports read from one file

/** True for a folder that holds tests by its name: `test`, `tests` or `__tests__`, or a .NET test project, a name that ends in `.Tests`, `.UnitTests` or `.IntegrationTests` in exactly this case (`Latests` and `X.Contests` do not). */
export const isTestFolder = (name: string): boolean => TEST_FOLDER.has(name) || DOTNET_TEST_FOLDER.test(name);

/** True for a file under a test folder (`isTestFolder`), or one whose name holds `.test.` or `.spec.`. */
export function isTestFile(path: string): boolean {
  const segments = path.split('/');
  const name = segments[segments.length - 1];
  return segments.slice(0, -1).some(isTestFolder) || name.includes('.test.') || name.includes('.spec.');
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot);
};

const isCode = (path: string): boolean => CODE_EXTENSIONS.includes(extensionOf(path));
const isPython = (path: string): boolean => extensionOf(path) === '.py';

/** The path without a code extension. */
const stemOf = (path: string): string => {
  const ext = extensionOf(path);
  return CODE_EXTENSIONS.includes(ext) ? path.slice(0, path.length - ext.length) : path;
};

const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A posix join of a folder and a relative specifier, `.` and `..` folded; undefined when it climbs out of the repository. */
function joinPosix(folder: string, spec: string): string | undefined {
  const out: string[] = folder === '' ? [] : folder.split('/');
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return undefined;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/** The module specifiers a JavaScript or TypeScript text names: `from '<x>'` (also `export * from`), `import('<x>')`, `import '<x>'`, `require('<x>')`. Fixed pattern. */
function jsSpecifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:from|import|require)\s*\(?\s*(['"])([^'"\n]{1,300})\1/g)) {
    out.push(m[2]);
    if (out.length >= MAX_IMPORTS) break;
  }
  return out;
}

/** The module paths a Python text imports, as written: `from pkg.mod import x`, `from .mod import x`, `import pkg.mod`; for `from <m> import a, b` also `<m>.a` and `<m>.b`, since a name may be a module. */
function pythonModules(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('from ')) {
      const rest = line.slice(5).trim();
      const space = rest.search(/\s/);
      if (space < 0) continue;
      const module = rest.slice(0, space);
      out.push(module);
      const after = rest.slice(space).trim();
      if (after.startsWith('import ')) {
        for (const part of after.slice(7).replace(/[()]/g, '').split(',').slice(0, 20)) {
          const name = part.trim().split(/\s+/)[0] ?? '';
          if (name !== '' && name !== '*') out.push(module.endsWith('.') ? module + name : module + '.' + name);
        }
      }
    } else if (line.startsWith('import ')) {
      for (const part of line.slice(7).split(',').slice(0, 20)) {
        const name = part.trim().split(/\s+/)[0] ?? '';
        if (name !== '') out.push(name);
      }
    }
    if (out.length >= MAX_IMPORTS) break;
  }
  return out;
}

/** A dotted Python module as a path without extension, relative dots resolved against the importing file's folder; undefined when a dot climbs out of the repository. */
function pythonPath(module: string, folder: string): string | undefined {
  let dots = 0;
  while (dots < module.length && module[dots] === '.') dots++;
  const rest = module.slice(dots).split('.').filter((s) => s !== '').join('/');
  if (dots === 0) return rest;
  let base = folder;
  for (let i = 1; i < dots; i++) {
    if (base === '') return undefined;
    base = folderOf(base);
  }
  return base === '' ? rest : rest === '' ? base : base + '/' + rest;
}

const isIdent = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_$]/.test(c);

/** True when `text` holds `name` as a whole identifier: the characters either side are no identifier character. Found with `indexOf`, so no pattern is built from the name. */
function usesName(text: string, name: string): boolean {
  let at = text.indexOf(name);
  while (at >= 0) {
    if (!isIdent(text[at - 1]) && !isIdent(text[at + name.length])) return true;
    at = text.indexOf(name, at + 1);
  }
  return false;
}

/** The names a code seed exports, by fixed patterns: TypeScript and JavaScript `export` declarations and `export { a, b as c }`, Python `def` and `class` at column 0 not starting with `_`, C# public class, interface, record, enum and struct. */
function exportedNames(path: string, text: string): string[] {
  const names: string[] = [];
  const ext = extensionOf(path);
  if (ext === '.py') {
    for (const line of text.split('\n')) {
      const m = /^(?:async\s+def|def|class)\s+([A-Za-z][A-Za-z0-9_]*)/.exec(line);
      if (m !== null) names.push(m[1]);
    }
  } else if (ext === '.cs') {
    for (const m of text.matchAll(/\bpublic\s+(?:(?:static|sealed|abstract|partial|readonly|unsafe|new)\s+)*(?:class|interface|record|enum|struct)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) names.push(m[1]);
  } else {
    for (const m of text.matchAll(/^[ \t]*export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|const|let|var|class|interface|type|enum|namespace)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) names.push(m[1]);
    for (const m of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]{0,2000})\}/g)) {
      for (const part of m[1].split(',')) {
        const bits = part.trim().split(/\s+/);
        const name = bits[bits.length - 1] ?? '';
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) names.push(name);
      }
    }
  }
  return names.filter((n) => n.length >= MIN_NAME && !STOPLIST.has(n.toLowerCase()));
}

/** The text of each path, read in slices of at most 100. */
function readAll(read: CandidateInput['read'], paths: readonly string[]): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  for (let i = 0; i < paths.length; i += SLICE) out.push(...read(paths.slice(i, i + SLICE)));
  return out;
}

const RANK = { test: 0, importer: 1, name: 2 } as const;

/**
 * The candidates of a reply (D-05, R6): tracked code files, other than the seeds, that import a seed (a `.js` specifier names a `.ts` source; a folder import names its `index` file), kind `test` when the file is a test,
 * and then the files that use a name a seed exports, kind `name`. A file that is both keeps the stronger reason. Tests come first, then importers, then name users, each in code point order of the path; at most `cap` are listed
 * and `left` counts the rest. A seed's own path, a `.claude/` or `.agents/` path, a rendered copy, a path under the config's `generated:` and a file over 256 KiB are never candidates; a `<name>:<path>` seed seeds nothing.
 */
export function buildCandidates(input: CandidateInput): CandidateList {
  const cap = input.cap ?? CANDIDATE_CAP;
  const trackedSet = new Set(input.tracked);
  const otherSeeds = new Set(input.seeds.filter((s) => otherPath(s) !== undefined)).size;
  const seeds = [...new Set(input.seeds)].filter((s) => otherPath(s) === undefined && trackedSet.has(s)).sort(byCodePoint);
  const seedSet = new Set(seeds);
  const codeSeeds = seeds.filter(isCode);
  const generated = configLists(input.config).generated;
  const rendered = new Set(input.rendered ?? []);

  // the stem a relative specifier or a dotted module resolves to, as the seed it names (a folder import names its `index` or `__init__` file)
  const byStem = new Map<string, string>();
  for (const seed of codeSeeds) {
    const stem = stemOf(seed);
    if (!byStem.has(stem)) byStem.set(stem, seed);
    const slash = stem.lastIndexOf('/');
    const last = stem.slice(slash + 1);
    if (slash > 0 && (last === 'index' || last === '__init__')) {
      const folder = stem.slice(0, slash);
      if (!byStem.has(folder)) byStem.set(folder, seed);
    }
  }
  const pythonSeed = (stem: string): string | undefined => {
    const exact = byStem.get(stem);
    if (exact !== undefined && isPython(exact)) return exact;
    if (stem === '') return undefined;
    for (const [key, seed] of byStem) if (isPython(seed) && key.endsWith('/' + stem)) return seed;
    return undefined;
  };

  const files = input.tracked
    .filter((p) => !seedSet.has(p) && isCode(p) && !p.startsWith('.claude/') && !p.startsWith('.agents/') && !rendered.has(p) && !generated.some((e) => matches(e, p)))
    .sort(byCodePoint);
  const texts = readAll(input.read, files);
  const seedTexts = readAll(input.read, codeSeeds);

  // names exported by the seeds: at most 20 a seed and 60 in all, each remembered with the first seed that exports it
  const nameSeed = new Map<string, string>();
  codeSeeds.forEach((seed, i) => {
    const text = seedTexts[i];
    if (text === undefined || text.length > MAX_BYTES) return;
    for (const name of [...new Set(exportedNames(seed, text))].slice(0, NAMES_PER_SEED)) {
      if (nameSeed.size >= NAMES_IN_ALL) return;
      if (!nameSeed.has(name)) nameSeed.set(name, seed);
    }
  });

  const found = new Map<string, Candidate>();
  files.forEach((path, i) => {
    const text = texts[i];
    if (text === undefined || text.length > MAX_BYTES) return;
    const folder = folderOf(path);
    let seed: string | undefined;
    if (isPython(path)) {
      for (const module of pythonModules(text)) {
        const stem = pythonPath(module, folder);
        if (stem === undefined) continue;
        seed = pythonSeed(stem);
        if (seed !== undefined) break;
      }
    } else if (!path.endsWith('.cs')) {
      for (const spec of jsSpecifiers(text)) {
        if (!spec.startsWith('.')) continue;
        const joined = joinPosix(folder, spec);
        if (joined === undefined) continue;
        seed = byStem.get(stemOf(joined));
        if (seed !== undefined) break;
      }
    }
    if (seed !== undefined) {
      found.set(path, { path, why: isTestFile(path) ? 'test' : 'importer', seed });
      return;
    }
    for (const [name, from] of nameSeed) {
      if (usesName(text, name)) {
        found.set(path, { path, why: 'name', seed: from, name });
        return;
      }
    }
  });
  const all = [...found.values()].sort((a, b) => (a.why === b.why ? byCodePoint(a.path, b.path) : RANK[a.why] - RANK[b.why]));
  return { listed: all.slice(0, cap), left: Math.max(0, all.length - cap), otherSeeds };
}
