// Phase 10.1.1 D-05 (CONTEXT Ruling: the reader lives in core, the writer in the CLI): reads the bytes `git archive
// --format=tar` writes into typed entries. Windows `tar` fails on any symlink in the tree and PATH decides which `tar`
// runs (RESEARCH Finding 5), so no tar program is spawned: the CLI reads the archive file and writes the entries itself.
// Pure: no node import, `Uint8Array` and `TextDecoder` only. The bytes are untrusted (file names are written by whoever
// opened the pull request), so a bad header or a cut archive is reported as `problem`, never thrown, and no read goes
// past the buffer.

export type TarEntryType = 'file' | 'dir' | 'symlink' | 'hardlink' | 'other';

export interface TarEntry {
  path: string;
  type: TarEntryType;
  size: number;
  data?: Uint8Array; // file entries only: a view of the archive bytes, not a copy
}

const BLOCK = 512;
const CHECKSUM_FROM = 148;
const CHECKSUM_TO = 156;

function isZeroBlock(bytes: Uint8Array, at: number): boolean {
  for (let i = at; i < at + BLOCK; i++) if (bytes[i] !== 0) return false;
  return true;
}

// A NUL-terminated text field, decoded as UTF-8.
function field(bytes: Uint8Array, from: number, to: number): string {
  let end = from;
  while (end < to && bytes[end] !== 0) end++;
  return new TextDecoder().decode(bytes.subarray(from, end));
}

// An octal number field: optional leading spaces, digits, then NUL or spaces. Anything else (an empty field, a
// base-256 size) does not read.
function octal(bytes: Uint8Array, from: number, to: number): number | undefined {
  const text = field(bytes, from, to).trim();
  if (!/^[0-7]{1,15}$/.test(text)) return undefined;
  return parseInt(text, 8);
}

function checksumOk(bytes: Uint8Array, at: number): boolean {
  const stored = octal(bytes, at + CHECKSUM_FROM, at + CHECKSUM_TO);
  if (stored === undefined) return false;
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= CHECKSUM_FROM && i < CHECKSUM_TO ? 0x20 : bytes[at + i]!;
  return sum === stored;
}

function typeOf(flag: number): TarEntryType {
  switch (flag) {
    case 0x30: // '0'
    case 0x00:
      return 'file';
    case 0x35: // '5'
      return 'dir';
    case 0x32: // '2'
      return 'symlink';
    case 0x31: // '1'
      return 'hardlink';
    default:
      return 'other';
  }
}

// pax records: `<len> <key>=<value>\n`, where len counts the whole record. undefined when a record is malformed.
function paxRecords(data: Uint8Array): Map<string, string> | undefined {
  const out = new Map<string, string>();
  let pos = 0;
  while (pos < data.length) {
    let digits = pos;
    while (digits < data.length && data[digits]! >= 0x30 && data[digits]! <= 0x39) digits++;
    if (digits === pos || digits - pos > 9 || data[digits] !== 0x20) return undefined;
    const len = Number(new TextDecoder().decode(data.subarray(pos, digits)));
    if (len <= digits - pos + 1 || pos + len > data.length || data[pos + len - 1] !== 0x0a) return undefined;
    const body = new TextDecoder().decode(data.subarray(digits + 1, pos + len - 1));
    const eq = body.indexOf('=');
    if (eq <= 0) return undefined;
    out.set(body.slice(0, eq), body.slice(eq + 1));
    pos += len;
  }
  return out;
}

/** D-05: every entry of a tar archive in order. Stops at the first bad header or cut archive with `problem` and the entries read before it. */
export function tarEntries(bytes: Uint8Array): { entries: TarEntry[]; problem?: string } {
  const entries: TarEntry[] = [];
  let pos = 0;
  let pax: Map<string, string> | undefined; // an `x` header applies to the next entry only
  for (;;) {
    if (pos + BLOCK > bytes.length) return { entries, problem: `truncated tar at offset ${pos}` };
    if (isZeroBlock(bytes, pos)) return { entries };
    if (!checksumOk(bytes, pos)) return { entries, problem: `tar header checksum mismatch at offset ${pos}` };
    const flag = bytes[pos + 156]!;
    let size = octal(bytes, pos + 124, pos + 136);
    if (size === undefined) return { entries, problem: `truncated tar at offset ${pos}` };
    const paxSize = pax?.get('size');
    if (paxSize !== undefined && /^[0-9]{1,15}$/.test(paxSize)) size = Number(paxSize);
    const type = typeOf(flag);
    // A link or a folder carries no data; every other header, the pax ones included, is followed by `size` bytes.
    const dataSize = type === 'symlink' || type === 'hardlink' || type === 'dir' ? 0 : size;
    const dataAt = pos + BLOCK;
    if (dataAt + dataSize > bytes.length) return { entries, problem: `truncated tar at offset ${pos}` };
    const data = bytes.subarray(dataAt, dataAt + dataSize);
    const next = dataAt + Math.ceil(dataSize / BLOCK) * BLOCK;
    if (flag === 0x78) {
      // 'x': pax records for the next entry
      const records = paxRecords(data);
      if (records === undefined) return { entries, problem: `bad pax record at offset ${pos}` };
      pax = new Map([...(pax ?? []), ...records]);
      pos = next;
      continue;
    }
    if (flag === 0x67) {
      // 'g': the global header, `comment=<sha>` in git's own archives
      pos = next;
      continue;
    }
    const name = field(bytes, pos, pos + 100);
    const prefix = field(bytes, pos + 345, pos + 500);
    const ustar = field(bytes, pos + 257, pos + 262) === 'ustar';
    let path = pax?.get('path') ?? (ustar && prefix !== '' ? `${prefix}/${name}` : name);
    if (type === 'dir') path = path.replace(/\/+$/, '');
    pax = undefined;
    entries.push(type === 'file' ? { path, type, size: dataSize, data } : { path, type, size: dataSize });
    pos = next;
  }
}

// review IN-01: current Windows also reserves CONIN$, CONOUT$ and the superscript forms COM¹ COM² COM³ LPT¹ LPT² LPT³
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

// macOS drops these from a name when it looks for it, so `.g<U+200C>it` would reach the .git folder.
const UNSEEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** D-05, T-10.1.1-05: why a tar path may not be written into the export, or undefined when it may. `windows` adds the names NTFS refuses. */
export function unsafeEntryReason(path: string, windows: boolean): string | undefined {
  if (path === '') return 'is empty';
  const segments = path.split('/');
  // Windows also reaches a .git folder through its 8.3 short name. Only the compare drops the unseen characters.
  const seen = segments.map((s) => s.replace(UNSEEN, ''));
  if (seen.some((s) => s.toLowerCase() === '.git' || (windows && /^git~[0-9]+$/i.test(s)))) return 'has a .git segment';
  if (path.startsWith('/') || /^[A-Za-z]:(?:[/]|$)/.test(path)) return 'is absolute';
  if (segments.includes('..')) return 'has a .. segment';
  if (path.includes('\x5c')) return 'holds a backslash'; // \x5c is the backslash itself
  // eslint-disable-next-line no-control-regex -- the control characters are what is refused
  if (/[\u0000-\u001f\u007f]/.test(path)) return 'holds a control character';
  if (!windows) return undefined;
  if (/[:<>"|?*]/.test(path)) return 'holds a character Windows forbids';
  // Windows drops the spaces before the dot, so `con .txt` is `con`
  if (segments.some((s) => DEVICE.test(s.split('.')[0]!.trimEnd()))) return 'is a Windows device name';
  if (segments.some((s) => s !== '.' && /[. ]$/.test(s))) return 'ends in a dot or space';
  return undefined;
}
