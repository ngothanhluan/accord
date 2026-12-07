// The entries of CHANGELOG.md and the two texts `accord upgrade` builds from them: the notes it prints and the body of the upgrade pull request.
// Pure text in and text out: the caller reads the file, picks the entries between the pinned and the running version, and writes what comes back.
// An entry from 0.30.0 on holds the parts `### New`, `### Changes to watch` and `### Fixes`; an older entry is prose and is shown as it was written.

export interface ChangelogParts {
  watch: string;
  new: string;
  fixes: string;
}

export interface ChangelogEntry {
  version: string;
  date: string;
  /** The entry's text under its heading, trimmed and with line feeds only. */
  text: string;
  /** Set when the entry holds all three part headings; each field is the text under its heading, trimmed. */
  parts?: ChangelogParts;
}

/** The longest upgrade pull request body in UTF-16 code units; GitHub's limit is 65,536 characters, so this leaves room. */
export const UPGRADE_BODY_CAP = 60000;

const ENTRY = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?) — (\d{4}-\d{2}-\d{2})$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const FIRST_LINE = 'Moves the version pin and regenerates the skill files.';
const WATCH = '### Changes to watch';
const NEW = '### New';
const FIXES = '### Fixes';

/** Whether a line opens or closes a fenced block of the text; the marker of the opener decides what closes it. */
function fenceStep(line: string, open: string | undefined): string | undefined {
  const m = FENCE.exec(line);
  if (m === null) return open;
  if (open === undefined) return m[1];
  return m[1]!.startsWith(open[0]!) && m[1]!.length >= open.length ? undefined : open;
}

/** The text under one part heading of an entry's lines, trimmed; empty when the entry has no such heading. */
function partText(lines: readonly string[], heading: string): string {
  let open: string | undefined;
  let inside = false;
  const out: string[] = [];
  for (const line of lines) {
    const wasOpen = open !== undefined;
    open = fenceStep(line, open);
    const heads = !wasOpen && open === undefined && line.startsWith('### ');
    if (heads) inside = line === heading;
    else if (inside) out.push(line);
  }
  return out.join('\n').trim();
}

/** Whether every part heading appears outside a fenced block. */
function holdsParts(lines: readonly string[]): boolean {
  const seen = new Set<string>();
  let open: string | undefined;
  for (const line of lines) {
    const wasOpen = open !== undefined;
    open = fenceStep(line, open);
    if (!wasOpen && open === undefined && line.startsWith('### ')) seen.add(line);
  }
  return seen.has(NEW) && seen.has(WATCH) && seen.has(FIXES);
}

/**
 * The release entries of a changelog, in file order (the file lists the newest first). Everything before the first `## ` heading is skipped, and so is every
 * section whose heading is not `## <version> — <date>`, which includes `## Unreleased`: notes that no release has shipped are never shown to anyone upgrading.
 */
export function changelogEntries(text: string): ChangelogEntry[] {
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n/g, '\n').split('\n');
  const found: { version: string; date: string; lines: string[] }[] = [];
  let current: { version: string; date: string; lines: string[] } | undefined;
  let open: string | undefined;
  for (const line of lines) {
    const wasOpen = open !== undefined;
    open = fenceStep(line, open);
    if (!wasOpen && open === undefined && line.startsWith('## ')) {
      const m = ENTRY.exec(line);
      current = m === null ? undefined : { version: m[1]!, date: m[2]!, lines: [] };
      if (current !== undefined) found.push(current);
    } else current?.lines.push(line);
  }
  return found.map((e) => {
    const entry: ChangelogEntry = { version: e.version, date: e.date, text: e.lines.join('\n').trim() };
    if (holdsParts(e.lines)) entry.parts = { watch: partText(e.lines, WATCH), new: partText(e.lines, NEW), fixes: partText(e.lines, FIXES) };
    return entry;
  });
}

/** Each control character other than a line feed (C0, delete and C1) becomes a space, so a changelog line cannot move the cursor or rewrite the screen. */
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const plain = (text: string): string => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ');

/** An inline code span: a run of backticks, text without that run, the same run; GitHub links nothing inside one. */
const CODE_SPAN = /(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
/**
 * What GitHub turns into a link, a notification or a close when it sits in a pull request body: `#12`, `owner/repo#12`, `@name`, `@org/team`, and the address of an issue or
 * pull request. The first group is the form that may follow a closing keyword; the text is never given a link of its own.
 */
const REFERENCE = /(?<![\w`])(?:[\w.-]+\/[\w.-]+)?#\d+|(?<![\w`@/])@[A-Za-z0-9][\w-]*(?:\/[\w-]+)?|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/\d+\S*/g;

/**
 * The text with every reference that GitHub would resolve in the repository the body lands in wrapped in a code span, so `Fixes #5` becomes ``Fixes `#5` `` and no longer
 * links, mentions or closes anything there. Text that is already in a code span or a fenced block is left as it is.
 */
function defang(text: string): string {
  let open: string | undefined;
  return text
    .split('\n')
    .map((line) => {
      const wasOpen = open !== undefined;
      open = fenceStep(line, open);
      if (wasOpen || open !== undefined) return line;
      let out = '';
      let at = 0;
      for (const m of line.matchAll(CODE_SPAN)) {
        out += line.slice(at, m.index).replace(REFERENCE, (r) => '`' + r + '`') + m[0];
        at = m.index + m[0].length;
      }
      return out + line.slice(at).replace(REFERENCE, (r) => '`' + r + '`');
    })
    .join('\n');
}

const indent = (text: string): string[] => plain(text).split('\n').map((l) => (l === '' ? '' : '  ' + l));

/**
 * The lines `accord upgrade` prints: `changes: accord <pinned> -> <running> (<k> releases)`, then each entry in the order given with its heading, indented two spaces.
 * An entry with parts shows Changes to watch, then New, then Fixes; a prose entry is shown as written. Nothing is returned for no entry.
 */
export function upgradeNotes(entries: readonly ChangelogEntry[], pinned: string, running: string): string[] {
  if (entries.length === 0) return [];
  const k = entries.length;
  const out = [plain(`changes: accord ${pinned} -> ${running} (${k} ${k === 1 ? 'release' : 'releases'})`)];
  for (const e of entries) {
    out.push(...indent(`## ${e.version} — ${e.date}`));
    if (e.parts === undefined) {
      if (e.text !== '') out.push(...indent(e.text));
    } else {
      for (const [heading, text] of [[WATCH, e.parts.watch], [NEW, e.parts.new], [FIXES, e.parts.fixes]] as const) {
        out.push(...indent(heading));
        if (text !== '') out.push(...indent(text));
      }
    }
    out.push('');
  }
  return out.slice(0, -1);
}

/**
 * The body of the upgrade pull request: a fixed first line, then for each entry in the order given its version, the Changes to watch of an entry with parts, and a link to its
 * GitHub Release. The text is written into a repository that is not accord's, so an issue number, a mention or an issue address in it is wrapped in a code span first (see
 * `defang`). Whole entries only: when the next entry would take the body past `cap` code units, the body ends with a link to the full changelog instead.
 */
export function upgradeBody(entries: readonly ChangelogEntry[], repositoryUrl: string, cap: number = UPGRADE_BODY_CAP): string {
  const url = plain(repositoryUrl);
  const head = `${FIRST_LINE}\n\n## Changes to watch\n`;
  const tail = `\nOlder releases: ${url}/blob/main/CHANGELOG.md\n`;
  let body = head;
  for (const [i, e] of entries.entries()) {
    const watch = e.parts?.watch ?? '';
    const block = `\n### ${e.version}\n\n` + (watch === '' ? '' : defang(plain(watch)) + '\n\n') + `Release notes: ${url}/releases/tag/v${plain(e.version)}\n`;
    const last = i === entries.length - 1;
    if (body.length + block.length + (last ? 0 : tail.length) > cap) return body + tail;
    body += block;
  }
  return body;
}
