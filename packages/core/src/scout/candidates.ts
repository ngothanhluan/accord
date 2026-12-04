// Phase 9 D-05: the wiring candidate list. From the tracked files and their text alone (no model, no index) it names the files likely wired to the files a scout reply lists: tests that import a seed and files that import one.
// Pure: no node import, no filesystem; the host hands it the tracked list and a read callback. No regular expression is built from reply text or file text (T-09-05): the patterns below are fixed.

/** The owner's budget for `## Wiring` (CONTEXT Ruling "`## Wiring` has its own budget", 2026-12-04): one line per candidate, at most this many; a constant, read from no saved reply. */
export const CANDIDATE_CAP = 12;

/** The extensions of the files whose text is read for imports. */
export const CODE_EXTENSIONS: readonly string[] = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** Why a file is a candidate: a test that imports a seed, a file that imports a seed, or a file that uses a name a seed exports. */
export interface Candidate {
  path: string;
  why: 'test' | 'importer' | 'name';
  seed: string;
  name?: string;
}

export interface CandidateInput {
  seeds: readonly string[]; // tracked paths of the reply's own repository `## Files`
  tracked: readonly string[];
  read: (paths: readonly string[]) => (string | undefined)[];
  cap?: number; // defaults to CANDIDATE_CAP; a rescore passes Infinity for its uncapped count
}

export interface CandidateList {
  listed: Candidate[];
  left: number; // candidates beyond the cap
  otherSeeds: number;
}

const SLICE = 100;
const TEST_FOLDER = new Set(['test', 'tests', '__tests__']);

/** True for a file under a `test`, `tests` or `__tests__` folder, or one whose name holds `.test.` or `.spec.`. */
export function isTestFile(path: string): boolean {
  const segments = path.split('/');
  const name = segments[segments.length - 1];
  return segments.slice(0, -1).some((s) => TEST_FOLDER.has(s)) || name.includes('.test.') || name.includes('.spec.');
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot);
};

/** The path without a known code extension. */
const stemOf = (path: string): string => {
  const ext = extensionOf(path);
  return CODE_EXTENSIONS.includes(ext) ? path.slice(0, path.length - ext.length) : path;
};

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

/** The module specifiers a JavaScript or TypeScript text names: `from '<x>'`, `import('<x>')`, `require('<x>')`. Fixed patterns only. */
function specifiersOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:from|import|require)\s*\(?\s*(['"])([^'"\n]{1,300})\1/g)) out.push(m[2]);
  return out;
}

/** The text of each path, read in slices of at most 100. */
function readAll(read: CandidateInput['read'], paths: readonly string[]): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  for (let i = 0; i < paths.length; i += SLICE) out.push(...read(paths.slice(i, i + SLICE)));
  return out;
}

/**
 * The candidates of a reply (D-05): tracked code files, other than the seeds, whose relative import specifier resolves to a seed (a `.js` specifier names a `.ts` source). A test file among them is kind `test`.
 * Tests come first, then importers, each in code point order of the path; at most `cap` are listed and `left` counts the rest.
 */
export function buildCandidates(input: CandidateInput): CandidateList {
  const cap = input.cap ?? CANDIDATE_CAP;
  const trackedSet = new Set(input.tracked);
  const seeds = [...new Set(input.seeds)].filter((s) => trackedSet.has(s)).sort(byCodePoint);
  const seedSet = new Set(seeds);
  const byStem = new Map<string, string>();
  for (const seed of seeds) {
    if (!CODE_EXTENSIONS.includes(extensionOf(seed))) continue;
    const stem = stemOf(seed);
    if (!byStem.has(stem)) byStem.set(stem, seed);
    const slash = stem.lastIndexOf('/');
    if (stem.slice(slash + 1) === 'index' && slash > 0) {
      const folder = stem.slice(0, slash);
      if (!byStem.has(folder)) byStem.set(folder, seed);
    }
  }
  const files = input.tracked.filter((p) => !seedSet.has(p) && CODE_EXTENSIONS.includes(extensionOf(p))).sort(byCodePoint);
  const texts = readAll(input.read, files);
  const found = new Map<string, Candidate>();
  files.forEach((path, i) => {
    const text = texts[i];
    if (text === undefined) return;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    for (const spec of specifiersOf(text)) {
      if (!spec.startsWith('.')) continue;
      const joined = joinPosix(folder, spec);
      if (joined === undefined) continue;
      const seed = byStem.get(stemOf(joined));
      if (seed === undefined) continue;
      found.set(path, { path, why: isTestFile(path) ? 'test' : 'importer', seed });
      return;
    }
  });
  const all = [...found.values()].sort((a, b) => (a.why === b.why ? byCodePoint(a.path, b.path) : a.why === 'test' ? -1 : 1));
  return { listed: all.slice(0, cap), left: Math.max(0, all.length - cap), otherSeeds: 0 };
}
