// A test that commits or merges may pass `-m` only a one-line ASCII message: on Windows the shell and the code
// page change an emoji or a line break on the way to git, so any other message goes through a file and
// `git commit -F <file> --cleanup=verbatim`. This scan reads the test sources the way spawn-surface.test.ts reads
// the production sources, and fails on a `commit` or `merge` call whose message holds a non-ASCII character
// or a line break. The message flag is `-m`, a short flags group that ends in `m` (`-am`, `-qm`), `--message=<text>`
// or `--message <text>`; a message written as literals joined by `+` is judged as one text. A message that is a
// variable or a call is not judged, since the scan cannot see its value.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const ownPath = fileURLToPath(import.meta.url);

interface Offence {
  line: number;
  text: string;
}

interface Scan {
  sites: number;
  offences: Offence[];
}

/** Blank whole-line comments rather than delete them, so reported line numbers stay accurate. */
function stripCommentLines(text: string): string {
  return text
    .split('\n')
    .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? '' : line))
    .join('\n');
}

function lineOf(text: string, at: number): number {
  return text.slice(0, at).split('\n').length;
}

/** The character a backslash escape at `i` stands for, and how many source characters it uses. */
function unescape(text: string, i: number): [string, number] {
  const n = text[i + 1];
  if (n === 'n') return ['\n', 2];
  if (n === 'r') return ['\r', 2];
  if (n === 't') return ['\t', 2];
  if (n === 'u' && text[i + 2] === '{') {
    const close = text.indexOf('}', i);
    const code = close < 0 ? Number.NaN : Number.parseInt(text.slice(i + 3, close), 16);
    return [Number.isNaN(code) ? '' : String.fromCodePoint(code), close < 0 ? 2 : close - i + 1];
  }
  if (n === 'u') return [String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 6), 16) || 0), 6];
  if (n === 'x') return [String.fromCharCode(Number.parseInt(text.slice(i + 2, i + 4), 16) || 0), 4];
  if (n === '\n') return ['', 2];
  return [n ?? '', 2];
}

/** The text with every backslash escape decoded. */
function decode(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; ) {
    if (raw[i] === '\\') {
      const [c, used] = unescape(raw, i);
      out += c;
      i += used;
    } else out += raw[i++];
  }
  return out;
}

/** The index just after the `{...}` group that opens at `open`. */
function skipBraces(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i + 1;
  }
  return text.length;
}

/** The raw source and the static value of the string literal that starts at `start`; undefined when none starts there. A template's `${...}` parts are left out of the value. */
function literalAt(text: string, start: number): { raw: string; value: string } | undefined {
  const q = text[start];
  if (q !== "'" && q !== '"' && q !== '`') return undefined;
  let value = '';
  for (let i = start + 1; i < text.length; ) {
    const c = text[i];
    if (c === '\\') {
      const [d, used] = unescape(text, i);
      value += d;
      i += used;
    } else if (c === q) return { raw: text.slice(start, i + 1), value };
    else if (q === '`' && c === '$' && text[i + 1] === '{') i = skipBraces(text, i + 1);
    else if (q !== '`' && c === '\n') return undefined;
    else {
      value += c;
      i++;
    }
  }
  return undefined;
}

/** The index of the bracket that encloses `at`, or -1. */
function enclosingOpen(text: string, at: number): number {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    const c = text[i];
    if (c === ')' || c === ']') depth++;
    else if (c === '(' || c === '[') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

/** The index just after the bracket group that opens at `open`. */
function groupEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(' || text[i] === '[' || text[i] === '{') depth++;
    else if ((text[i] === ')' || text[i] === ']' || text[i] === '}') && --depth === 0) return i + 1;
  }
  return text.length;
}

/**
 * The message that starts at `start`: a string literal and every literal joined to it by `+`. `skip` characters of the first literal's value are left out (the `--message=` of an inline
 * flag). A joined part that is not a literal ends the text read, so the part already read is still judged. Undefined when no literal starts at `start`.
 */
function messageAt(text: string, start: number, skip = 0): { raw: string; value: string } | undefined {
  const first = literalAt(text, start);
  if (first === undefined) return undefined;
  let raw = first.raw;
  let value = first.value.slice(skip);
  let end = start + first.raw.length;
  for (;;) {
    const plus = /^\s*\+\s*/.exec(text.slice(end));
    if (plus === null) break;
    const next = literalAt(text, end + plus[0].length);
    if (next === undefined) break;
    raw += ' + ' + next.raw;
    value += next.value;
    end += plus[0].length + next.raw.length;
  }
  return { raw, value };
}

const bad = (message: string): boolean => /[\r\n]/.test(message) || [...message].some((c) => (c.codePointAt(0) ?? 0) > 0x7f);

/** Every `-m` of a `commit` or `merge` call in a test source, and the ones whose message is not one line of ASCII. */
function scanMessageFlags(source: string): Scan {
  const text = stripCommentLines(source);
  const offences: Offence[] = [];
  let sites = 0;
  const seen = new Set<number>();
  // Array form: a quoted `commit` or `merge` (exact word, so `commit-tree` is not one) and a `-m` literal in the same group.
  for (const word of text.matchAll(/(['"`])(?:commit|merge)\1/g)) {
    const open = enclosingOpen(text, word.index);
    if (open < 0) continue;
    const group = text.slice(open, groupEnd(text, open));
    for (const flag of group.matchAll(/(['"`])(?:-[A-Za-z]*m|--message)\1\s*,\s*|(['"`])--message=/g)) {
      const at = open + flag.index;
      if (at < word.index || seen.has(at)) continue;
      seen.add(at);
      sites++;
      // `'--message=<text>'` is one literal whose value starts with the flag; every other form has the message in the next argument.
      const literal = flag[2] !== undefined ? messageAt(text, at, '--message='.length) : messageAt(text, at + flag[0].length);
      if (literal !== undefined && bad(literal.value)) offences.push({ line: lineOf(text, at), text: literal.raw });
    }
  }
  // Shell form: `git ... commit ... -m '<message>'` (or `-am`, `--message=`) written inside a string literal.
  for (const m of text.matchAll(/\bgit\b[^\n]*?\b(?:commit|merge)\b[^\n]*?\s(?:-[A-Za-z]*m|--message=?)\s*(\\?)(['"])/g)) {
    sites++;
    const start = m.index + m[0].length;
    const end = text.indexOf(m[2], start);
    const raw = text.slice(start, end < 0 ? text.length : end);
    const message = decode(m[1] === '\\' ? raw.replace(/\\$/, '') : raw);
    if (bad(message)) offences.push({ line: lineOf(text, m.index), text: raw });
  }
  return { sites, offences };
}

/** The `-m` messages in a test source that hold a non-ASCII character or a line break. */
function badMessageFlags(source: string): Offence[] {
  return scanMessageFlags(source).offences;
}

const CHECK = String.fromCharCode(0x2713);
const E_ACUTE = String.fromCharCode(0xe9);

it('risk:regression a commit or merge -m message with a non-ASCII character or a line break is an offence, and a one-line ASCII message is not (12-ac-8, D-11)', () => {
  const offending = [
    `run("git commit -m '${CHECK} done'");`,
    "run(['commit', '-q', '-m', 'a\\nb']);",
    "run(['merge', '--no-ff', '-m', `one\ntwo`]);",
    `run(['commit', '-m', 'caf${E_ACUTE}']);`,
    `run(['commit', '-m', 'u\\u{2713}']);`,
    `run("git merge --no-ff -m \\"${E_ACUTE}\\"");`,
    // a short flags group that ends in `m`, in both forms
    `run(['commit', '-am', 'caf${E_ACUTE}']);`,
    `run(['commit', '-qm', 'a\\nb']);`,
    `run("git commit -am '${CHECK} done'");`,
    `run("git commit -q -am 'a\\nb'");`,
    // the long flag, glued to its text or separate
    `run(['commit', '--message=${CHECK}']);`,
    `run(['commit', '--message', '${CHECK}']);`,
    `run("git commit --message='${CHECK} done'");`,
    `run("git commit --message '${CHECK} done'");`,
    // a message built from joined literals is judged as one text
    "run(['commit', '-m', 'a' + '\\n']);",
    `run(['commit', '-m', 'a' + 'b' + '${CHECK}']);`,
    `run(['commit', '-am', 'a' + "\\n" + id]);`,
    `run(['commit', '--message=a' + '${E_ACUTE}']);`,
  ];
  for (const text of offending) expect(badMessageFlags(text), text).toHaveLength(1);
  const clean = [
    "run(\"git commit -m 'init'\");",
    "run(['commit', '-q', '-m', 'init']);",
    "run(['commit', '-q', '-m', id]);",
    `run(['tag', '-a', '-m', '${E_ACUTE}']);`,
    "run(['branch', '-m', 'x']);",
    `run(['commit-tree', 'abc', '-m', '${E_ACUTE}']);`,
    `// run(['commit', '-m', '${CHECK}']);`,
    "run(['commit', '-m', `${subject}`]);",
    "run(['commit', '-am', 'init']);",
    "run(['commit', '--message=init']);",
    "run(['commit', '-m', 'a' + 'b']);",
    // not judged: the scan cannot see the value of a variable, so it stops at one
    "run(['commit', '-m', prefix + '\\n']);",
    "run(['commit', '-m', 'a' + id]);",
    "run(['branch', '-am', 'x']);",
    `run(['tag', '--message=${E_ACUTE}']);`,
  ];
  for (const text of clean) expect(badMessageFlags(text), text).toEqual([]);
  // The offence names its line, counted from 1.
  expect(badMessageFlags(`const a = 1;\nconst b = 2;\nrun(['commit', '-m', 'x${CHECK}']);\n`).map((o) => o.line)).toEqual([3]);
  // Guard the guard: the scan counts the calls it looked at.
  expect(scanMessageFlags("run(['commit', '-q', '-m', 'init']);\nrun(\"git commit -m 'x'\");").sites).toBe(2);
});

it('risk:regression no test source commits or merges with a -m message that is not one line of ASCII (12-ac-8, D-11)', () => {
  const dirs = [join(repoRoot, 'test')];
  for (const pkg of readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })) if (pkg.isDirectory()) dirs.push(join(repoRoot, 'packages', pkg.name, 'test'));
  const files: string[] = [];
  for (const dir of dirs) {
    let entries;
    try {
      entries = readdirSync(dir, { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of entries) if (d.isFile() && d.name.endsWith('.ts') && join(d.parentPath, d.name) !== ownPath) files.push(join(d.parentPath, d.name));
  }
  expect(files.length).toBeGreaterThan(50);
  let sites = 0;
  const offenders: string[] = [];
  for (const file of files) {
    const scan = scanMessageFlags(readFileSync(file, 'utf8'));
    sites += scan.sites;
    for (const o of scan.offences) offenders.push(`${relative(repoRoot, file).split(sep).join('/')}:${o.line}: ${o.text}`);
  }
  // A scan that looked at nothing would pass for free.
  expect(sites).toBeGreaterThan(50);
  expect(offenders).toEqual([]);
});
